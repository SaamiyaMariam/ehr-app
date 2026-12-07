// seed-samples provisions fictional records for one explicitly selected practice.
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	"ehr-backend/internal/database"
	"ehr-backend/internal/sampledata"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	workspace := flag.String("workspace", "", "workspace UUID to seed")
	ownerEmail := flag.String("owner-email", "", "owner login email of the workspace to seed")
	flag.Parse()
	if flag.NArg() != 0 || (*workspace == "") == (*ownerEmail == "") {
		return fmt.Errorf("specify exactly one of --workspace UUID or --owner-email EMAIL")
	}
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		return fmt.Errorf("DATABASE_URL is required")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	pool, err := database.Connect(ctx, url)
	if err != nil {
		return err
	}
	defer pool.Close()
	if *ownerEmail != "" {
		if err := pool.QueryRow(ctx, `SELECT w.id FROM workspaces w
			JOIN login_accounts a ON a.user_id = w.owner_user_id AND a.workspace_id = w.id
			WHERE LOWER(a.email) = $1`, strings.ToLower(strings.TrimSpace(*ownerEmail))).Scan(workspace); err != nil {
			return fmt.Errorf("find workspace by owner login: %w", err)
		}
	}
	added, err := sampledata.Seed(ctx, pool, *workspace)
	if err != nil {
		return err
	}
	if !added {
		fmt.Println("Workspace already seeded; existing records preserved.")
		return nil
	}
	fmt.Println("Added 15 sample patients, 5 payers and 15 linked primary insurance policies.")
	return nil
}
