package handlers

import "github.com/go-playground/validator/v10"

// validate: one validator for all handlers; it caches each struct's rules, so it is built once
var validate = validator.New()

// ErrorResponse: every error reply, {"error": "<message>"}
type ErrorResponse struct {
	Error string `json:"error" example:"Account not found"`
}
