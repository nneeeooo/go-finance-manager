package handlers_test

import (
	"fmt"
	"testing"
	"time"

	"finance-api/internal/database"
	"finance-api/internal/models"

	"github.com/google/uuid"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// Accounts saved before external_id existed had only monobank_account_id: Migrate copies it over.
// Own database: changing a table's columns would break the statements other tests have prepared on testDB.
func TestMigrateCopiesLegacyMonobankAccountID(t *testing.T) {
	sysDB, err := gorm.Open(postgres.Open(fmt.Sprintf("host=%s port=%s user=%s password=%s dbname=postgres sslmode=%s",
		testCfg.PostgresHost, testCfg.PostgresPort, testCfg.PostgresUser, testCfg.PostgresPassword, testCfg.PostgresSSLMode)),
		&gorm.Config{Logger: logger.Discard})
	if err != nil {
		t.Fatal(err)
	}
	name := fmt.Sprintf("finance_db_test_migrate_%d", time.Now().UnixNano())
	if err := sysDB.Exec("CREATE DATABASE " + name).Error; err != nil {
		t.Fatal(err)
	}
	cfg := *testCfg
	cfg.PostgresDB = name
	db := database.Connect(&cfg)
	defer func() {
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
		sysDB.Exec("DROP DATABASE IF EXISTS " + name + " WITH (FORCE)")
	}()

	if err := database.Migrate(db); err != nil {
		t.Fatal(err)
	}
	user := models.User{ID: uuid.Must(uuid.NewV7()), Email: name + "@example.com", Role: models.RoleRegular}
	if err := db.Create(&user).Error; err != nil {
		t.Fatal(err)
	}
	legacy := models.Account{UserID: user.ID, Bank: models.BankMonobank, Name: "Legacy", Currency: 980}
	current := models.Account{UserID: user.ID, Bank: models.BankMonobank, Name: "Current", Currency: 980, ExternalID: "kept"}
	db.Create(&legacy)
	db.Create(&current)
	db.Exec("ALTER TABLE accounts ADD COLUMN monobank_account_id text NOT NULL DEFAULT ''")
	db.Exec("UPDATE accounts SET monobank_account_id = 'old_id' WHERE id = ?", legacy.ID)
	db.Exec("UPDATE accounts SET monobank_account_id = 'other' WHERE id = ?", current.ID)

	if err := database.Migrate(db); err != nil {
		t.Fatal(err)
	}

	var ids []struct {
		ID         uuid.UUID
		ExternalID string
	}
	db.Raw("SELECT id, external_id FROM accounts").Scan(&ids)
	for _, a := range ids {
		want := map[uuid.UUID]string{legacy.ID: "old_id", current.ID: "kept"}[a.ID]
		if a.ExternalID != want {
			t.Fatalf("account %s: external_id %q, want %q", a.ID, a.ExternalID, want)
		}
	}
	if len(ids) != 2 {
		t.Fatalf("expected 2 accounts, got %d", len(ids))
	}

	// Before verification existed: linked Monobank accounts stay on the webhook
	db.Exec("ALTER TABLE accounts DROP COLUMN monobank_verified")
	if err := database.Migrate(db); err != nil {
		t.Fatal(err)
	}
	var verified int64
	db.Model(&models.Account{}).Where("monobank_verified").Count(&verified)
	if verified != 2 {
		t.Fatalf("expected both linked accounts verified after the backfill, got %d", verified)
	}
}
