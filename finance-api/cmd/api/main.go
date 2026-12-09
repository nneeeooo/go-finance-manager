// @title Finance API
// @version 1.0
// @description API for managing personal finances.
// @host localhost:8080
// @BasePath /api/v1
// @securityDefinitions.apikey BearerAuth
// @in header
// @name Authorization
// @description "Bearer <access_token>" from /auth/login, /auth/register or /auth/refresh
package main

import (
	"finance-api/internal/config"
	"finance-api/internal/database"
	"finance-api/internal/routes"
	"finance-api/internal/services"
	"os"

	"github.com/gin-gonic/gin"

	redoc "github.com/mvrilo/go-redoc"
	ginredoc "github.com/mvrilo/go-redoc/gin"

	_ "finance-api/docs"
)

func main() {
	cfg := config.Load("../.env")
	db := database.Connect(cfg)

	if err := database.Migrate(db); err != nil {
		panic(err)
	}

	// Allow-list: the default emails (lytvyn349@gmail.com is the admin) plus ALLOWED_REGISTRATION_EMAILS
	if err := services.SeedAccess(db, os.Getenv("ALLOWED_REGISTRATION_EMAILS")); err != nil {
		panic(err)
	}

	// No CORS: the browser always talks to one origin (Vite proxies /api and /auth in dev, nginx in production).
	// The Monobank webhook's secret is in its query, so that path stays out of the request log.
	r := gin.New()
	r.Use(gin.LoggerWithConfig(gin.LoggerConfig{SkipPaths: []string{"/api/v1/webhooks/monobank"}}), gin.Recovery())

	if cfg.GinMode == gin.ReleaseMode {
		gin.SetMode(gin.ReleaseMode)
	}

	r.Use(func(c *gin.Context) {
		c.Set("db", db)
		c.Set("config", cfg)

		c.Next()
	})

	routes.Register(r, cfg)

	doc := redoc.Redoc{
		Title:       "Finance API",
		Description: "API for managing personal finances.",
		SpecFile:    "./docs/swagger.json",
		SpecPath:    "/docs/openapi.json",
		DocsPath:    "/docs",
	}

	r.Use(ginredoc.New(doc))

	if err := r.Run(":" + cfg.AppPort); err != nil {
		panic(err)
	}
}
