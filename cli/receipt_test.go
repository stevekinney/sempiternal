package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func TestReceiptsBindRequestIdentityBeforeDispatch(t *testing.T) {
	directory := t.TempDir()
	selection := target{Context: "local", Namespace: "fixture", WorkflowID: "workflow"}
	input := map[string]any{"private": "payload value"}
	var group sync.WaitGroup
	identities := make(chan receipt, 4)
	for range cap(identities) {
		group.Go(func() {
			identity, err := prepareReceipt(directory, "grpc://localhost:7233", selection, "request", input)
			if err != nil {
				t.Errorf("prepare: %v", err)
				return
			}
			identities <- identity
		})
	}
	group.Wait()
	close(identities)
	var operationID string
	for identity := range identities {
		if operationID != "" && operationID != identity.OperationID {
			t.Fatal("concurrent preparation changed the operation identity")
		}
		operationID = identity.OperationID
	}
	if operationID == "" {
		t.Fatal("no receipt persisted")
	}
	raw, err := os.ReadFile(filepath.Join(directory, operationID+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var stored receiptRecord
	if err := json.Unmarshal(raw, &stored); err != nil {
		t.Fatal(err)
	}
	if stored.Fingerprint != digest(input) || stored.Target != selection {
		t.Fatalf("unexpected receipt: %+v", stored)
	}
	if _, err := prepareReceipt(directory, "grpc://localhost:7233", selection, "request", map[string]any{"private": "different"}); !errors.Is(err, errReceiptConflict) {
		t.Fatalf("expected request identity conflict, got %v", err)
	}
}
