//go:build windows

package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"runtime"
	"sync"
	"syscall"
	"unsafe"
)

const (
	serviceWin32OwnProcess = 0x00000010

	serviceStopped      = 0x00000001
	serviceStartPending = 0x00000002
	serviceStopPending  = 0x00000003
	serviceRunning      = 0x00000004

	serviceAcceptStop     = 0x00000001
	serviceAcceptShutdown = 0x00000004

	serviceControlStop        = 0x00000001
	serviceControlInterrogate = 0x00000004
	serviceControlShutdown    = 0x00000005

	winNoError                          = 0
	winErrorCallNotImplemented          = 120
	winErrorFailedServiceCtrlConnect    = 1063
	defaultWindowsServiceName           = "SelfXPrintAgent"
)

var (
	modAdvapi32                       = syscall.NewLazyDLL("advapi32.dll")
	procStartServiceCtrlDispatcherW   = modAdvapi32.NewProc("StartServiceCtrlDispatcherW")
	procRegisterServiceCtrlHandlerExW = modAdvapi32.NewProc("RegisterServiceCtrlHandlerExW")
	procSetServiceStatus              = modAdvapi32.NewProc("SetServiceStatus")
)

type serviceTableEntryW struct {
	lpServiceName *uint16
	lpServiceProc uintptr
}

type serviceStatus struct {
	dwServiceType             uint32
	dwCurrentState            uint32
	dwControlsAccepted        uint32
	dwWin32ExitCode           uint32
	dwServiceSpecificExitCode uint32
	dwCheckPoint              uint32
	dwWaitHint                uint32
}

type windowsServiceRuntime struct {
	mu           sync.Mutex
	serviceName  string
	namePtr      *uint16
	statusHandle uintptr
	current      serviceStatus
	runFn        func(ctx context.Context) error
	cancel       context.CancelFunc
	runErr       error
}

var (
	activeWinSvcMu sync.Mutex
	activeWinSvc   *windowsServiceRuntime
)

func (r *windowsServiceRuntime) reportStatus(state, controls, exitCode, checkPoint, waitHint uint32) {
	r.mu.Lock()
	r.current = serviceStatus{
		dwServiceType:      serviceWin32OwnProcess,
		dwCurrentState:     state,
		dwControlsAccepted: controls,
		dwWin32ExitCode:    exitCode,
		dwCheckPoint:       checkPoint,
		dwWaitHint:         waitHint,
	}
	st := r.current
	handle := r.statusHandle
	r.mu.Unlock()

	if handle != 0 {
		_, _, _ = procSetServiceStatus.Call(handle, uintptr(unsafe.Pointer(&st)))
		runtime.KeepAlive(&st)
	}
}

func (r *windowsServiceRuntime) reportCurrentStatus() {
	r.mu.Lock()
	st := r.current
	handle := r.statusHandle
	r.mu.Unlock()

	if handle != 0 {
		_, _, _ = procSetServiceStatus.Call(handle, uintptr(unsafe.Pointer(&st)))
		runtime.KeepAlive(&st)
	}
}

func winServiceControlHandler(dwControl, _dwEventType, _lpEventData, _lpContext uintptr) uintptr {
	activeWinSvcMu.Lock()
	svc := activeWinSvc
	activeWinSvcMu.Unlock()
	if svc == nil {
		return winNoError
	}

	switch uint32(dwControl) {
	case serviceControlStop, serviceControlShutdown:
		log.Printf("[WinService] Received SCM stop/shutdown signal (control=%d); stopping gracefully...", dwControl)
		svc.reportStatus(serviceStopPending, 0, winNoError, 1, 10000)
		svc.mu.Lock()
		cancel := svc.cancel
		svc.mu.Unlock()
		if cancel != nil {
			cancel()
		}
		return winNoError

	case serviceControlInterrogate:
		svc.reportCurrentStatus()
		return winNoError

	default:
		return winErrorCallNotImplemented
	}
}

func winServiceMain(_argc, _argv uintptr) uintptr {
	activeWinSvcMu.Lock()
	svc := activeWinSvc
	activeWinSvcMu.Unlock()
	if svc == nil {
		return 0
	}

	handlerCB := syscall.NewCallback(winServiceControlHandler)
	handle, _, callErr := procRegisterServiceCtrlHandlerExW.Call(
		uintptr(unsafe.Pointer(svc.namePtr)),
		handlerCB,
		0,
	)
	runtime.KeepAlive(svc.namePtr)
	if handle == 0 {
		svc.mu.Lock()
		svc.runErr = fmt.Errorf("RegisterServiceCtrlHandlerExW(%q) failed: %w", svc.serviceName, callErr)
		svc.mu.Unlock()
		return 0
	}

	svc.mu.Lock()
	svc.statusHandle = handle
	ctx, cancel := context.WithCancel(context.Background())
	svc.cancel = cancel
	runFn := svc.runFn
	svc.mu.Unlock()

	// Transition: START_PENDING -> RUNNING once daemon goroutine starts.
	svc.reportStatus(serviceStartPending, 0, winNoError, 1, 5000)

	doneCh := make(chan error, 1)
	go func() {
		doneCh <- runFn(ctx)
	}()

	svc.reportStatus(serviceRunning, serviceAcceptStop|serviceAcceptShutdown, winNoError, 0, 0)
	log.Printf("[WinService] Service %q reported SERVICE_RUNNING to SCM.", svc.serviceName)

	err := <-doneCh
	cancel()

	exitCode := uint32(winNoError)
	if err != nil && !errors.Is(err, context.Canceled) {
		exitCode = 1
		svc.mu.Lock()
		svc.runErr = err
		svc.mu.Unlock()
		log.Printf("[WinService] Service %q exited with error: %v", svc.serviceName, err)
	} else {
		log.Printf("[WinService] Service %q stopped cleanly.", svc.serviceName)
	}

	svc.reportStatus(serviceStopped, 0, exitCode, 0, 0)
	return 0
}

// runAsWindowsService hands execution over to Windows Service Control Manager (SCM)
// when --service is passed. Returns (true, err) if SCM handled execution, or (false, nil)
// when running interactively (console mode).
func runAsWindowsService(serviceName string, forceService bool, run func(ctx context.Context) error) (bool, error) {
	if !forceService {
		return false, nil
	}
	if serviceName == "" {
		serviceName = defaultWindowsServiceName
	}

	namePtr, err := syscall.UTF16PtrFromString(serviceName)
	if err != nil {
		return true, fmt.Errorf("invalid Windows service name %q: %w", serviceName, err)
	}

	rt := &windowsServiceRuntime{
		serviceName: serviceName,
		namePtr:     namePtr,
		runFn:       run,
	}

	activeWinSvcMu.Lock()
	activeWinSvc = rt
	activeWinSvcMu.Unlock()
	defer func() {
		activeWinSvcMu.Lock()
		activeWinSvc = nil
		activeWinSvcMu.Unlock()
	}()

	serviceMainCB := syscall.NewCallback(winServiceMain)
	entries := [2]serviceTableEntryW{
		{
			lpServiceName: namePtr,
			lpServiceProc: serviceMainCB,
		},
		{
			lpServiceName: nil,
			lpServiceProc: 0,
		},
	}

	r1, _, callErr := procStartServiceCtrlDispatcherW.Call(uintptr(unsafe.Pointer(&entries[0])))
	runtime.KeepAlive(namePtr)
	runtime.KeepAlive(&entries)

	if r1 == 0 {
		if errno, ok := callErr.(syscall.Errno); ok && errno == winErrorFailedServiceCtrlConnect {
			return true, fmt.Errorf("StartServiceCtrlDispatcherW failed (ERROR_FAILED_SERVICE_CONTROLLER_CONNECT): --service must be started by Windows Service Control Manager (sc start %s)", serviceName)
		}
		return true, fmt.Errorf("StartServiceCtrlDispatcherW(%q) failed: %w", serviceName, callErr)
	}

	rt.mu.Lock()
	runErr := rt.runErr
	rt.mu.Unlock()
	return true, runErr
}
