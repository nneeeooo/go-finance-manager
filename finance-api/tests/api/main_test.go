package api_test

import (
	"fmt"
	"os"
	"testing"
)

var config *Config

func TestMain(m *testing.M) {
	config = Load()

	// Black-box tests against a running API: skipped where none is configured (CI runs ./internal/...)
	if config.BaseURL == "" {
		fmt.Println("TEST_API_BASEURL is not set: skipping the live API tests")
		os.Exit(0)
	}

	os.Exit(m.Run())
}
