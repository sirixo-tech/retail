//go:build !windows

package main

import "context"

// runAsWindowsService is a no-op on non-Windows operating systems (macOS / Linux),
// where LaunchAgent or systemd manages daemon auto-start natively.
func runAsWindowsService(_serviceName string, _forceService bool, _run func(ctx context.Context) error) (bool, error) {
	return false, nil
}
