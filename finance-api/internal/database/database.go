package database

import (
	"fmt"
	"log"

	"finance-api/internal/config"
	"finance-api/internal/models"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func Connect(cfg *config.Config) *gorm.DB {
	dsn := fmt.Sprintf(
		"host=%s user=%s password=%s dbname=%s port=%s sslmode=%s",
		cfg.PostgresHost,
		cfg.PostgresUser,
		cfg.PostgresPassword,
		cfg.PostgresDB,
		cfg.PostgresPort,
		cfg.PostgresSSLMode,
	)

	gormConfig := &gorm.Config{}
	if cfg.GinMode == "test" {
		gormConfig.Logger = logger.Discard
	}

	db, err := gorm.Open(postgres.Open(dsn), gormConfig)
	if err != nil {
		log.Fatal("Failed to connect database:", err)
	}

	if cfg.GinMode != "test" {
		log.Println("Database connected")
	}

	return db
}

// Migrate creates or updates every table (used by the server and the tests)
func Migrate(db *gorm.DB) error {
	// Accounts linked before verification existed keep receiving the webhook (they were linked by their owners)
	backfillVerified := db.Migrator().HasTable(&models.Account{}) && !db.Migrator().HasColumn(&models.Account{}, "MonobankVerified")
	if err := db.AutoMigrate(
		&models.User{},
		&models.Account{},
		&models.Transaction{},
		&models.Loan{},
		&models.RefreshTokenFamily{},
		&models.RefreshToken{},
		&models.AllowedEmail{},
		&models.Session{},
	); err != nil {
		return err
	}
	if backfillVerified {
		if err := db.Exec("UPDATE accounts SET monobank_verified = true WHERE bank = ? AND external_id <> ''", models.BankMonobank).Error; err != nil {
			return err
		}
	}
	// accounts.monobank_account_id was a copy of external_id. Keep the old value where external_id is empty; the
	// column itself stays (unused) until it is dropped by hand.
	if db.Migrator().HasColumn(&models.Account{}, "monobank_account_id") {
		return db.Exec("UPDATE accounts SET external_id = monobank_account_id WHERE external_id = '' AND monobank_account_id <> ''").Error
	}
	return nil
}
