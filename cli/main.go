package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"syscall"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	err := runNativeServer(ctx, os.Stdin, os.Stdout)
	stop()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func runNativeServer(ctx context.Context, stdin io.Reader, stdout io.Writer) error {
	input := bufio.NewReader(stdin)
	line, err := input.ReadBytes('\n')
	if errors.Is(err, io.EOF) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read native server configuration: %w", err)
	}
	var options localServerOptions
	if err := json.Unmarshal(line, &options); err != nil {
		return fmt.Errorf("decode native server configuration: %w", err)
	}
	if options.StandaloneUI == nil {
		if err := options.configureDynamicOverrides(); err != nil {
			return err
		}
	}
	lifetime, cancel := withStdinLifetime(ctx, input)
	defer cancel(nil)
	if options.StandaloneUI != nil {
		err = serveStandaloneUI(lifetime, *options.StandaloneUI, stdout)
	} else {
		err = serveLocalTemporal(lifetime, options, stdout)
	}
	if err != nil {
		return err
	}
	if cause := context.Cause(lifetime); cause != nil && !errors.Is(cause, context.Canceled) {
		return cause
	}
	return nil
}
