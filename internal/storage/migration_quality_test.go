package storage

import (
	"context"
	"path/filepath"
	"testing"
)

func TestFailedMigrationRollsBackColumnsAndVersion(t *testing.T) {
	db, err := OpenNoMigrate(filepath.Join(t.TempDir(), "upgrade.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec(initialSchema); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("ALTER TABLE users ADD COLUMN teacher_note TEXT; PRAGMA user_version=1;"); err != nil {
		t.Fatal(err)
	}
	if err = MigrateUp(context.Background(), db); err == nil {
		t.Fatal("конфликт существующей колонки пропущен")
	}
	var version, partial int
	if err = db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 1 {
		t.Fatalf("версия после неуспеха: %d, %v", version, err)
	}
	if err = db.QueryRow("SELECT COUNT(*) FROM pragma_table_info('users') WHERE name='email'").Scan(&partial); err != nil || partial != 0 {
		t.Fatalf("частичное применение миграции: %d %v", partial, err)
	}
	if _, err = db.Exec("ALTER TABLE users DROP COLUMN teacher_note"); err != nil {
		t.Fatal(err)
	}
	if err = MigrateUp(context.Background(), db); err != nil {
		t.Fatal("повтор после исправления причины", err)
	}
	if _, err = db.Exec("PRAGMA user_version=99"); err != nil {
		t.Fatal(err)
	}
	if err = MigrateUp(context.Background(), db); err == nil {
		t.Fatal("принята незнакомая будущая схема")
	}
	if err = db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 99 {
		t.Fatal("перезаписана версия будущей схемы", err)
	}
}
