//go:build windows

package storage

import (
	"fmt"
	"syscall"
	"unicode/utf16"
	"unsafe"

	"github.com/egoist/mygo"
)

type credential struct {
	Flags, Type             uint32
	TargetName              *uint16
	Comment                 *uint16
	LastWritten             [2]uint32
	BlobSize                uint32
	Blob                    *byte
	Persist, AttributeCount uint32
	Attributes              uintptr
	TargetAlias, UserName   *uint16
}

func legacySecret(service, account string) ([]byte, error) {
	target := fmt.Sprintf("BaseDeck:%d:%s:%d:%s", len(utf16.Encode([]rune(service))), service, len(utf16.Encode([]rune(account))), account)
	name, err := syscall.UTF16PtrFromString(target)
	if err != nil {
		return nil, err
	}
	dll := syscall.NewLazyDLL("advapi32.dll")
	read := dll.NewProc("CredReadW")
	free := dll.NewProc("CredFree")
	var ptr *credential
	ok, _, err := read.Call(uintptr(unsafe.Pointer(name)), 1, 0, uintptr(unsafe.Pointer(&ptr)))
	if ok == 0 {
		if err == syscall.Errno(1168) {
			return nil, mygo.ErrSecretNotFound
		}
		return nil, err
	}
	defer free.Call(uintptr(unsafe.Pointer(ptr)))
	c := ptr
	if c.BlobSize == 0 {
		return []byte{}, nil
	}
	return append([]byte(nil), unsafe.Slice(c.Blob, c.BlobSize)...), nil
}
