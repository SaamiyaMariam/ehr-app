package main

import (
	"context"
	"ehr-backend/migrations"
	"log"
	"os"
)

func main() {
	if err := migrations.Run(context.Background(), os.Getenv("DATABASE_URL"), os.Getenv("DATABASE_SCHEMA")); err != nil {
		log.Fatal(err)
	}
	log.Println("Database migrations complete")
}
