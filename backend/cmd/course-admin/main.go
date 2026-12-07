// course-admin grants course management access to an existing login, or
// bootstraps the first administrator on an invitation-only installation.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/mail"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"

	"ehr-backend/internal/auth"
	"ehr-backend/internal/database"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	email := flag.String("email", "", "existing login email to grant course administration")
	create := flag.Bool("create", false, "create the first admin if absent; requires COURSE_ADMIN_PASSWORD")
	username := flag.String("username", "", "username for a new admin (required with --create)")
	flag.Parse()
	address := strings.ToLower(strings.TrimSpace(*email))
	parsed, err := mail.ParseAddress(address)
	if err != nil || parsed.Address != address || len(address) > 254 || flag.NArg() != 0 {
		return fmt.Errorf("provide --email with a valid login email")
	}
	if os.Getenv("DATABASE_URL") == "" {
		return fmt.Errorf("DATABASE_URL is required")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	pool, err := database.Connect(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		return err
	}
	defer pool.Close()
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var id string
	var active bool
	err = tx.QueryRow(ctx, `SELECT user_id,is_active FROM login_accounts WHERE LOWER(email)=$1 FOR UPDATE`, address).Scan(&id, &active)
	if errors.Is(err, pgx.ErrNoRows) && *create {
		password := os.Getenv("COURSE_ADMIN_PASSWORD")
		name := strings.TrimSpace(*username)
		if len(password) < 8 || len(password) > 72 || len(name) < 1 || len(name) > 100 {
			return fmt.Errorf("--create requires --username and COURSE_ADMIN_PASSWORD (8 to 72 bytes)")
		}
		hash, hashErr := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
		if hashErr != nil {
			return hashErr
		}
		user, createErr := auth.ProvisionAccount(ctx, tx, auth.SignupRequest{FirstName: "Course", LastName: "Administrator", Username: name, Email: address}, string(hash), nil)
		if createErr != nil {
			return createErr
		}
		id = user.ID
		active = true
		err = nil
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("no login with that email; use --create --username NAME to bootstrap a new administrator")
	}
	if err != nil {
		return err
	}
	if !active {
		return fmt.Errorf("the login is inactive; reactivate it before granting course access")
	}
	if _, err = tx.Exec(ctx, `UPDATE login_accounts SET is_course_admin=TRUE,access_disabled=FALSE,access_expires_at=NULL WHERE user_id=$1`, id); err != nil {
		return err
	}
	if err = tx.Commit(ctx); err != nil {
		return err
	}
	fmt.Println("Course administrator access granted. Sign in and open Course Administration on the dashboard.")
	return nil
}
