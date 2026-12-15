package storage

import (
	"context"
	"path/filepath"
	"testing"
)

func TestAccountMigrationPreservesVersionOneUsersAndSessions(t *testing.T) {
	db, err := OpenNoMigrate(filepath.Join(t.TempDir(), "previous.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(initialSchema); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`PRAGMA user_version=1;
		INSERT INTO users(id,login,login_key,password_hash,role,full_name,group_number)
		VALUES (3,'Старый','старый','old-hash','student','Старый Ученик','01');
		INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (X'1234',3,424242);`); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := MigrateUp(context.Background(), db); err != nil {
			t.Fatal(err)
		}
	}
	var version int
	if err := db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 4 {
		t.Fatalf("версия после миграции = %d, ошибка %v", version, err)
	}
	var email, name, hash string
	if err := db.QueryRow(`SELECT email,full_name,password_hash FROM users JOIN sessions ON user_id=id WHERE token_hash=X'1234'`).Scan(&email, &name, &hash); err != nil {
		t.Fatal(err)
	}
	if email != "" || name != "Старый Ученик" || hash != "old-hash" {
		t.Fatal("миграция изменила прежний аккаунт")
	}
}

func TestAssignmentDraftMigrationPreservesPublishedAssignments(t *testing.T) {
	db, err := OpenNoMigrate(filepath.Join(t.TempDir(), "classroom.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, step := range []string{initialSchema, accountSchema, reviewContextSchema, `PRAGMA user_version=3;
		INSERT INTO users(id,login,login_key,password_hash,role,full_name) VALUES(1,'old','old','hash','teacher','Преподаватель');
		INSERT INTO subjects(id,title,invite_code,created_by) VALUES(1,'Предмет','ABC123',1);
		INSERT INTO subject_teachers VALUES(1,1);
		INSERT INTO assignments VALUES(5,1,'Тема','Условия','[{"number":1,"max":2}]','original.tex','old-version');`} {
		if _, err := db.Exec(step); err != nil {
			t.Fatal(err)
		}
	}
	for range 2 {
		if err := MigrateUp(context.Background(), db); err != nil {
			t.Fatal(err)
		}
	}
	var version, old, drafts int
	if err := db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 4 {
		t.Fatal(version, err)
	}
	if err := db.QueryRow("SELECT count(*) FROM assignments WHERE id=5 AND reference_file='original.tex' AND reference_version='old-version'").Scan(&old); err != nil || old != 1 {
		t.Fatal(old, err)
	}
	if err := db.QueryRow("SELECT count(*) FROM assignment_drafts").Scan(&drafts); err != nil || drafts != 0 {
		t.Fatal(drafts, err)
	}
}
