package handlers

import (
	"crypto/subtle"
	"finance-api/internal/config"
	monobank_dto "finance-api/internal/dto/monobank"
	"finance-api/internal/models"
	"finance-api/internal/services"
	"net/http"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// webhookAllowed: the request carries MONOBANK_WEBHOOK_SECRET. Monobank can only call a fixed URL, so the secret
// comes in its query (?token=); main.go keeps this path out of the request log. Writes the error otherwise.
// No secret configured: the webhook is off (404), never open.
func webhookAllowed(c *gin.Context) bool {
	cfg := c.MustGet("config").(*config.Config)
	if cfg.MonobankWebhookSecret == "" {
		c.JSON(http.StatusNotFound, gin.H{"error": "The Monobank webhook is off: set MONOBANK_WEBHOOK_SECRET"})
		return false
	}

	provided := c.Query("token")
	if provided == "" {
		provided = c.Query("secret")
	}
	if provided == "" {
		provided = c.GetHeader("X-Webhook-Secret")
	}
	if provided == "" {
		provided = c.GetHeader("X-Token")
	}

	if subtle.ConstantTimeCompare([]byte(provided), []byte(cfg.MonobankWebhookSecret)) != 1 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized webhook token"})
		return false
	}
	return true
}

// MonobankWebhookCheck godoc
// @Summary Monobank webhook check
// @Description Monobank calls it with GET when the webhook is set. The MONOBANK_WEBHOOK_SECRET must come as ?token=,
// @Description ?secret=, X-Webhook-Secret or X-Token; without that variable the webhook is off (404).
// @Tags webhooks
// @Produce json
// @Success 200 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse "Wrong webhook secret"
// @Failure 404 {object} ErrorResponse "Webhook off (no secret configured)"
// @Router /webhooks/monobank [get]
func MonobankWebhookCheck(c *gin.Context) {
	if !webhookAllowed(c) {
		return
	}

	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

// MonobankWebhookReceive godoc
// @Summary Monobank statement item
// @Description Saves one live purchase (idempotent, same id as a month fetch) and, unless a newer operation is
// @Description already saved, the account's balance. Events for an unknown account are ignored (200).
// @Tags webhooks
// @Accept json
// @Produce json
// @Param request body monobank_dto.WebhookRequest true "Monobank StatementItem event"
// @Success 200 {object} map[string]any
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse "Wrong webhook secret"
// @Failure 404 {object} ErrorResponse "Webhook off (no secret configured)"
// @Router /webhooks/monobank [post]
func MonobankWebhookReceive(c *gin.Context) {
	if !webhookAllowed(c) {
		return
	}

	var req monobank_dto.WebhookRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid webhook payload"})
		return
	}

	// Monobank may send an empty ping payload on initial webhook registration
	if req.Type != "StatementItem" || req.Data.StatementItem.ID == "" {
		c.JSON(http.StatusOK, gin.H{"status": "ignored", "reason": "non-statement event"})
		return
	}

	db := c.MustGet("db").(*gorm.DB)
	item := req.Data.StatementItem

	// 1. Every verified account linked to this Monobank account id (a shared card can be linked by two users).
	// Only exact matches whose owner proved access with a token: a guess (e.g. by currency) or a copied id could put
	// the purchase into another user's account. Unknown accounts answer 200, or Monobank keeps retrying them.
	var accounts []models.Account
	if req.Data.Account != "" {
		if err := db.Where("bank = ? AND external_id = ? AND monobank_verified", models.BankMonobank, req.Data.Account).Find(&accounts).Error; err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to find the account"})
			return
		}
	}
	if len(accounts) == 0 {
		c.JSON(http.StatusOK, gin.H{"status": "ignored", "reason": "unknown account"})
		return
	}

	// 2. Per account the same row (and deterministic id, which includes the account) as a month fetch of this item
	statement := models.MonobankStatement{
		ID: item.ID, Time: item.Time, Description: item.Description, MCC: item.MCC, Amount: item.Amount,
		OperationAmount: item.OperationAmount, CurrencyCode: item.CurrencyCode, CommissionRate: item.CommissionRate,
		CashbackAmount: item.CashbackAmount, Balance: item.Balance, Hold: item.Hold, ReceiptID: item.ReceiptID,
		Comment: item.Comment,
	}
	saved := make([]gin.H, len(accounts))
	err := db.Transaction(func(tx *gorm.DB) error {
		for i, account := range accounts {
			transaction := services.MonobankTransaction(account, statement)
			saved[i] = gin.H{"transaction_id": transaction.ID, "account_id": account.ID}
			if err := saveWebhookItem(tx, account, transaction); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to save webhook transaction"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"status":         "ok",
		"transaction_id": saved[0]["transaction_id"],
		"account_id":     saved[0]["account_id"],
		"saved":          saved,
	})
}

// saveWebhookItem upserts the operation (idempotent: a later event of the same item updates hold, balance, etc.)
// and the account balance: own money, as the row computed it (Monobank's minus the credit limit). A retried older
// event must not overwrite the balance of a newer operation, so the balance changes only when none is saved.
func saveWebhookItem(tx *gorm.DB, account models.Account, transaction models.Transaction) error {
	if err := tx.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "id"}},
		DoUpdates: clause.AssignmentColumns([]string{
			"hold", "balance", "amount", "operation_amount", "cashback_amount", "commission_rate", "updated_at",
		}),
	}).Create(&transaction).Error; err != nil {
		return err
	}
	var newer int64
	if err := tx.Model(&models.Transaction{}).
		Where("account_id = ? AND occurred_at > ?", account.ID, transaction.OccurredAt).Count(&newer).Error; err != nil {
		return err
	}
	if newer > 0 {
		return nil
	}
	return tx.Model(&account).Update("balance", transaction.Balance).Error
}
