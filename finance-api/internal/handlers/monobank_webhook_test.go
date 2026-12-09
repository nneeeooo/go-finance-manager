package handlers_test

import (
	"encoding/json"
	"finance-api/internal/models"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/steinfletcher/apitest"
)

// webhookSecret: MONOBANK_WEBHOOK_SECRET of the test config (set in TestMain)
const webhookSecret = "secret-token-xyz-123"

func TestMonobankWebhookCheck(t *testing.T) {
	apitest.New().
		Handler(router).
		Get("/api/v1/webhooks/monobank").
		Query("token", webhookSecret).
		Expect(t).
		Status(http.StatusOK).
		Assert(func(res *http.Response, _ *http.Request) error {
			var resp map[string]any
			if err := json.NewDecoder(res.Body).Decode(&resp); err != nil {
				return err
			}
			if resp["status"] != "ok" {
				return fmt.Errorf("expected status ok, got %v", resp["status"])
			}
			return nil
		}).
		End()
}

func TestMonobankWebhookReceivePing(t *testing.T) {
	// Monobank non-statement ping event on initial registration
	apitest.New().
		Handler(router).
		Post("/api/v1/webhooks/monobank").
		Query("token", webhookSecret).
		JSON(`{
			"type": "Ping",
			"data": {}
		}`).
		Expect(t).
		Status(http.StatusOK).
		End()
}

func TestMonobankWebhookReceiveTransactionAndBalanceUpdate(t *testing.T) {
	userID := createTestUser(t)

	// Create Monobank account with known ExternalID
	cardExternalID := fmt.Sprintf("mono_card_%d", time.Now().UnixNano())
	account := models.Account{
		ID:               uuid.Must(uuid.NewV7()),
		UserID:           uuid.Must(uuid.Parse(userID)),
		Bank:             models.BankMonobank,
		ExternalID:       cardExternalID,
		MonobankVerified: true,
		Name:             "Monobank Black",
		Currency:         980,
		Balance:          500000, // 5,000.00 UAH
	}
	testDB.Create(&account)

	monoTxID := fmt.Sprintf("tx_mono_%d", time.Now().UnixNano())
	nowUnix := time.Now().Unix()

	// 1. Send live webhook statement item (Initial Purchase with HOLD)
	webhookPayload := fmt.Sprintf(`{
		"type": "StatementItem",
		"data": {
			"account": "%s",
			"statementItem": {
				"id": "%s",
				"time": %d,
				"description": "Silpo Supermarket",
				"mcc": 5411,
				"originalMcc": 5411,
				"hold": true,
				"amount": -25050,
				"operationAmount": -25050,
				"currencyCode": 980,
				"commissionRate": 0,
				"cashbackAmount": 250,
				"balance": 474950,
				"comment": "Apple Pay"
			}
		}
	}`, cardExternalID, monoTxID, nowUnix)

	var resp struct {
		Status        string    `json:"status"`
		TransactionID uuid.UUID `json:"transaction_id"`
		AccountID     uuid.UUID `json:"account_id"`
	}

	apitest.New().
		Handler(router).
		Post("/api/v1/webhooks/monobank").
		Query("token", webhookSecret).
		JSON(webhookPayload).
		Expect(t).
		Status(http.StatusOK).
		Assert(func(res *http.Response, _ *http.Request) error {
			return json.NewDecoder(res.Body).Decode(&resp)
		}).
		End()

	if resp.Status != "ok" || resp.TransactionID == uuid.Nil {
		t.Fatalf("unexpected webhook response: %+v", resp)
	}

	// Verify transaction saved in database
	var tx models.Transaction
	if err := testDB.First(&tx, "id = ?", resp.TransactionID).Error; err != nil {
		t.Fatalf("transaction not found in DB: %v", err)
	}

	if tx.Amount != -25050 || *tx.ExternalID != monoTxID || !tx.Hold {
		t.Fatalf("transaction data mismatch: %+v", tx)
	}

	// Verify account balance updated in DB
	var updatedAccount models.Account
	testDB.First(&updatedAccount, "id = ?", account.ID)
	if updatedAccount.Balance != 474950 {
		t.Fatalf("expected account balance to update to 474950, got %d", updatedAccount.Balance)
	}

	// 2. Test Idempotency / Settlement (HOLD cleared, updated balance)
	settlePayload := fmt.Sprintf(`{
		"type": "StatementItem",
		"data": {
			"account": "%s",
			"statementItem": {
				"id": "%s",
				"time": %d,
				"description": "Silpo Supermarket",
				"mcc": 5411,
				"originalMcc": 5411,
				"hold": false,
				"amount": -25050,
				"operationAmount": -25050,
				"currencyCode": 980,
				"commissionRate": 0,
				"cashbackAmount": 250,
				"balance": 474950
			}
		}
	}`, cardExternalID, monoTxID, nowUnix)

	apitest.New().
		Handler(router).
		Post("/api/v1/webhooks/monobank").
		Query("token", webhookSecret).
		JSON(settlePayload).
		Expect(t).
		Status(http.StatusOK).
		End()

	// Verify hold is now false and no duplicate was created
	var count int64
	testDB.Model(&models.Transaction{}).Where("external_id = ?", monoTxID).Count(&count)
	if count != 1 {
		t.Fatalf("expected exactly 1 transaction, got %d (duplicate created!)", count)
	}

	testDB.First(&tx, "id = ?", resp.TransactionID)
	if tx.Hold != false {
		t.Fatalf("expected hold to be updated to false, got %v", tx.Hold)
	}
}

// An event for an account nobody linked is ignored: it must never land in another user's account of that currency
func TestMonobankWebhookUnknownAccountIgnored(t *testing.T) {
	userID := createTestUser(t)
	other := models.Account{
		ID:         uuid.Must(uuid.NewV7()),
		UserID:     uuid.Must(uuid.Parse(userID)),
		Bank:       models.BankMonobank,
		ExternalID: fmt.Sprintf("someone_card_%d", time.Now().UnixNano()),
		Name:       "Someone's Monobank",
		Currency:   980,
		Balance:    100000,
	}
	testDB.Create(&other)

	monoTxID := fmt.Sprintf("tx_unknown_%d", time.Now().UnixNano())
	payload := fmt.Sprintf(`{
		"type": "StatementItem",
		"data": {
			"account": "not_linked_%d",
			"statementItem": {"id": "%s", "time": %d, "description": "Taxi", "mcc": 4121, "amount": -15000, "currencyCode": 980, "balance": 85000}
		}
	}`, time.Now().UnixNano(), monoTxID, time.Now().Unix())

	apitest.New().
		Handler(router).
		Post("/api/v1/webhooks/monobank").
		Query("token", webhookSecret).
		JSON(payload).
		Expect(t).
		Status(http.StatusOK).
		End()

	var count int64
	testDB.Model(&models.Transaction{}).Where("external_id = ?", monoTxID).Count(&count)
	if count != 0 {
		t.Fatalf("expected the event to be ignored, %d operations saved", count)
	}
	var after models.Account
	testDB.First(&after, "id = ?", other.ID)
	if after.Balance != 100000 {
		t.Fatalf("another account's balance changed to %d", after.Balance)
	}
}

// An account that only claims a card's id (no token ever read it) gets none of its purchases
func TestMonobankWebhookSkipsUnverifiedAccount(t *testing.T) {
	card := fmt.Sprintf("claimed_card_%d", time.Now().UnixNano())
	owner := models.Account{
		ID: uuid.Must(uuid.NewV7()), UserID: uuid.Must(uuid.Parse(createTestUser(t))), Bank: models.BankMonobank,
		ExternalID: card, MonobankVerified: true, Name: "Owner", Currency: 980,
	}
	copied := models.Account{
		ID: uuid.Must(uuid.NewV7()), UserID: uuid.Must(uuid.Parse(createTestUser(t))), Bank: models.BankMonobank,
		ExternalID: card, Name: "Copied id", Currency: 980,
	}
	testDB.Create(&owner)
	testDB.Create(&copied)

	apitest.New().
		Handler(router).
		Post("/api/v1/webhooks/monobank").
		Query("token", webhookSecret).
		JSON(fmt.Sprintf(`{"type": "StatementItem", "data": {"account": "%s", "statementItem":
			{"id": "claimed_%d", "time": %d, "description": "Shop", "mcc": 5411, "amount": -100, "currencyCode": 980, "balance": 4200}}}`,
			card, time.Now().UnixNano(), time.Now().Unix())).
		Expect(t).
		Status(http.StatusOK).
		End()

	count := func(id uuid.UUID) (n int64) {
		testDB.Model(&models.Transaction{}).Where("account_id = ?", id).Count(&n)
		return n
	}
	if count(owner.ID) != 1 || count(copied.ID) != 0 {
		t.Fatalf("owner %d, unverified %d operations; want 1 and 0", count(owner.ID), count(copied.ID))
	}
}

// A shared card linked by two users: both accounts get the purchase and the balance
func TestMonobankWebhookSharedCardReachesEveryLinkedAccount(t *testing.T) {
	card := fmt.Sprintf("shared_card_%d", time.Now().UnixNano())
	var ids []uuid.UUID
	for range 2 {
		a := models.Account{
			ID: uuid.Must(uuid.NewV7()), UserID: uuid.Must(uuid.Parse(createTestUser(t))), Bank: models.BankMonobank,
			ExternalID: card, MonobankVerified: true, Name: "Family card", Currency: 980,
		}
		testDB.Create(&a)
		ids = append(ids, a.ID)
	}

	apitest.New().
		Handler(router).
		Post("/api/v1/webhooks/monobank").
		Query("token", webhookSecret).
		JSON(fmt.Sprintf(`{"type": "StatementItem", "data": {"account": "%s", "statementItem":
			{"id": "shared_%d", "time": %d, "description": "Shop", "mcc": 5411, "amount": -100, "currencyCode": 980, "balance": 4200}}}`,
			card, time.Now().UnixNano(), time.Now().Unix())).
		Expect(t).
		Status(http.StatusOK).
		End()

	for _, id := range ids {
		var ops int64
		testDB.Model(&models.Transaction{}).Where("account_id = ?", id).Count(&ops)
		var a models.Account
		testDB.First(&a, "id = ?", id)
		if ops != 1 || a.Balance != 4200 {
			t.Fatalf("account %s: %d operations, balance %d; want 1 and 4200", id, ops, a.Balance)
		}
	}
}

// A retried older event saves its operation but keeps the balance of the newer one
func TestMonobankWebhookOlderEventKeepsBalance(t *testing.T) {
	userID := createTestUser(t)
	card := fmt.Sprintf("order_card_%d", time.Now().UnixNano())
	account := models.Account{
		ID: uuid.Must(uuid.NewV7()), UserID: uuid.Must(uuid.Parse(userID)), Bank: models.BankMonobank,
		ExternalID: card, MonobankVerified: true, Name: "Mono", Currency: 980,
	}
	testDB.Create(&account)

	send := func(id string, at int64, balance int64) {
		apitest.New().
			Handler(router).
			Post("/api/v1/webhooks/monobank").
			Query("token", webhookSecret).
			JSON(fmt.Sprintf(`{"type": "StatementItem", "data": {"account": "%s", "statementItem":
				{"id": "%s", "time": %d, "description": "Shop", "mcc": 5411, "amount": -100, "currencyCode": 980, "balance": %d}}}`,
				card, id, at, balance)).
			Expect(t).
			Status(http.StatusOK).
			End()
	}
	now := time.Now().Unix()
	send(fmt.Sprintf("new_%d", now), now, 7000)
	send(fmt.Sprintf("old_%d", now), now-3600, 9000) // delivered late

	var after models.Account
	testDB.First(&after, "id = ?", account.ID)
	if after.Balance != 7000 {
		t.Fatalf("expected the newer balance 7000, got %d", after.Balance)
	}
}

func TestMonobankWebhookAuthSecret(t *testing.T) {
	// 1. Request without secret -> 401
	apitest.New().
		Handler(router).
		Get("/api/v1/webhooks/monobank").
		Expect(t).
		Status(http.StatusUnauthorized).
		End()

	// 2. Request with query param ?token=... -> 200
	apitest.New().
		Handler(router).
		Get("/api/v1/webhooks/monobank").
		QueryParams(map[string]string{
			"token": webhookSecret,
		}).
		Expect(t).
		Status(http.StatusOK).
		End()

	// 3. Request with header X-Webhook-Secret -> 200
	apitest.New().
		Handler(router).
		Get("/api/v1/webhooks/monobank").
		Header("X-Webhook-Secret", webhookSecret).
		Expect(t).
		Status(http.StatusOK).
		End()

	// 4. Wrong secret -> 401
	apitest.New().
		Handler(router).
		Get("/api/v1/webhooks/monobank").
		Query("token", "wrong").
		Expect(t).
		Status(http.StatusUnauthorized).
		End()
}

// No MONOBANK_WEBHOOK_SECRET: the webhook is off, not open
func TestMonobankWebhookOffWithoutSecret(t *testing.T) {
	testCfg.MonobankWebhookSecret = ""
	defer func() { testCfg.MonobankWebhookSecret = webhookSecret }()

	apitest.New().
		Handler(router).
		Post("/api/v1/webhooks/monobank").
		JSON(`{"type": "StatementItem", "data": {"account": "x", "statementItem": {"id": "y", "time": 1, "amount": -1, "currencyCode": 980}}}`).
		Expect(t).
		Status(http.StatusNotFound).
		End()
}
