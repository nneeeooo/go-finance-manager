package config_test

import (
	"finance-api/internal/config"
	"os"
	"testing"
)

func TestConfigLoad(t *testing.T) {
	// Set minimum required environment variables
	os.Setenv("APP_JWT_SECRET", "test-secret-at-least-32-characters-long")
	os.Setenv("POSTGRES_HOST", "localhost")

	cfg := config.Load("non-existent-file.env")
	if cfg == nil {
		t.Fatal("expected config to be loaded from environment")
	}

	if cfg.JWTSecret != "test-secret-at-least-32-characters-long" {
		t.Fatalf("expected the JWT secret from the environment, got '%s'", cfg.JWTSecret)
	}

	if cfg.MonobankRateLimitSeconds != 60 {
		t.Fatalf("expected default rate limit 60, got %d", cfg.MonobankRateLimitSeconds)
	}
}
