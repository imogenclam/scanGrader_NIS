package storage

import (
	"context"
	"database/sql"
	_ "embed"
	"fmt"
)

//go:embed migrations/001_classroom.sql
var initialSchema string

//go:embed migrations/002_accounts.sql
var accountSchema string

//go:embed migrations/003_review_context.sql
var reviewContextSchema string

//go:embed migrations/004_assignment_drafts.sql
var assignmentDraftSchema string

func MigrateUp(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var version int
	if err := tx.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	migrations := [...]string{initialSchema, accountSchema, reviewContextSchema, assignmentDraftSchema}
	if version < 0 || version > len(migrations) {
		return fmt.Errorf("неподдерживаемая версия базы %d", version)
	}
	if version == len(migrations) {
		return tx.Commit()
	}
	for i := version; i < len(migrations); i++ {
		if _, err := tx.ExecContext(ctx, migrations[i]); err != nil {
			return fmt.Errorf("миграция %d: %w", i+1, err)
		}
	}
	if _, err := tx.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version=%d", len(migrations))); err != nil {
		return err
	}
	return tx.Commit()
}
