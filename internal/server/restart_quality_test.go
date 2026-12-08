package server

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestRestartPreservesOriginalAndProcessesTheNextStudent(t *testing.T) {
	a, _ := setupQueue(t)
	original := filepath.Join(a.files, "work.pdf")
	before, err := os.ReadFile(original)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = a.db.Exec("UPDATE submissions SET state='processing' WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	if _, err = a.db.Exec("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(X'0A',2,0)"); err != nil {
		t.Fatal(err)
	}
	if _, err = a.db.Exec("INSERT INTO submissions(id,assignment_id,student_id,pdf_file,reference_version) SELECT 2,assignment_id,3,pdf_file,reference_version FROM submissions WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	if err = a.Start(); err != nil {
		t.Fatal(err)
	}
	a.notify()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		var state string
		if err = a.db.QueryRowContext(ctx, "SELECT state FROM submissions WHERE id=2").Scan(&state); err != nil {
			t.Fatal(err)
		}
		if state == "draft" {
			break
		}
		select {
		case <-ctx.Done():
			t.Fatal("очередь не обработала следующую работу")
		case <-time.After(10 * time.Millisecond):
		}
	}
	var state, reason string
	var sessions int
	if err = a.db.QueryRow("SELECT state,reason FROM submissions WHERE id=1").Scan(&state, &reason); err != nil || state != "manual" || reason == "" {
		t.Fatalf("прерванная работа: %s %q %v", state, reason, err)
	}
	if err = a.db.QueryRow("SELECT count(*) FROM sessions WHERE token_hash=X'0A'").Scan(&sessions); err != nil || sessions != 0 {
		t.Fatal("истёкшая сессия сохранилась", err)
	}
	after, err := os.ReadFile(original)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatal("восстановление очереди изменило скан")
	}
}

func TestEditedReferenceNeverProducesDraftForEarlierVersion(t *testing.T) {
	a, calls := setupQueue(t)
	ref := filepath.Join(a.files, "ref.tex")
	if err := os.WriteFile(ref, []byte("Новая редакция эталона"), 0600); err != nil {
		t.Fatal(err)
	}
	worked, err := a.next(context.Background())
	if err != nil || !worked {
		t.Fatalf("получение задания очереди: %v %v", worked, err)
	}
	var state, reason string
	var draft, final *string
	if err = a.db.QueryRow("SELECT state, reason, draft, final FROM submissions WHERE id=1").Scan(&state, &reason, &draft, &final); err != nil {
		t.Fatal(err)
	}
	if state != "manual" || reason == "" || draft != nil || final != nil || *calls != 0 {
		t.Fatalf("новый эталон использован для старой сдачи: состояние=%s, вызовов=%d", state, *calls)
	}
}
