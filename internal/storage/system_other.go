//go:build !darwin

package storage

import "github.com/egoist/mygo"

func platformSecretGet(service, account string) ([]byte, error) {
	return mygo.Secrets.Service(service).Get(account)
}
func platformSecretSet(service, account string, value []byte) error {
	return mygo.Secrets.Service(service).Set(account, value)
}
