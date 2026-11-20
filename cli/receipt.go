package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

type receipt struct {
	OperationID string `json:"operationId"`
	RequestID   string `json:"requestId"`
	RunID       string `json:"runId,omitempty"`
}

type receiptRecord struct {
	Receipt     receipt `json:"receipt"`
	Target      target  `json:"target"`
	Endpoint    string  `json:"endpoint"`
	Fingerprint string  `json:"fingerprint"`
}

func digest(parts ...any) string {
	encoded, _ := json.Marshal(parts)
	hash := sha256.Sum256(encoded)
	return hex.EncodeToString(hash[:])
}

var errReceiptConflict = errors.New("request ID already bound to different input")

func prepareReceipt(directory, endpoint string, target target, requestID string, input any) (receipt, error) {
	key := digest("workflow.start", endpoint, target.Namespace, requestID)
	current := receiptRecord{
		Receipt: receipt{OperationID: key, RequestID: requestID},
		Target:  target, Endpoint: endpoint,
		Fingerprint: digest(input),
	}
	path := filepath.Join(directory, key+".json")
	if err := writeReceipt(directory, path, current); err != nil {
		if !errors.Is(err, os.ErrExist) {
			return receipt{}, err
		}
		contents, err := os.ReadFile(path)
		if err != nil {
			return receipt{}, err
		}
		var stored receiptRecord
		if err := json.Unmarshal(contents, &stored); err != nil {
			return receipt{}, err
		}
		if stored != current {
			return receipt{}, errReceiptConflict
		}
	}
	return current.Receipt, nil
}

// Publish a fully written receipt atomically and retain its original identity across processes.
func writeReceipt(directory, path string, record any) error {
	if err := os.MkdirAll(directory, 0700); err != nil {
		return err
	}
	file, err := os.CreateTemp(directory, ".receipt-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	writeError := json.NewEncoder(file).Encode(record)
	syncError := file.Sync()
	closeError := file.Close()
	if err := errors.Join(writeError, syncError, closeError); err != nil {
		return err
	}
	if err := os.Link(file.Name(), path); err != nil {
		return err
	}
	handle, err := os.Open(directory)
	if err != nil {
		return fmt.Errorf("open receipt directory: %w", err)
	}
	defer handle.Close()
	return handle.Sync()
}

func acceptedReceiptPath(directory, operationID string) string {
	return filepath.Join(directory, operationID+".accepted.json")
}
