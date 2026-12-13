package connectors

import (
	"database/sql/driver"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/godror/godror"
	"github.com/zoubingwu/basedeck/internal/model"
)

var oracleHost = regexp.MustCompile(`^[a-zA-Z0-9_.:-]+$`)
var oracleService = regexp.MustCompile(`^[a-zA-Z0-9_.$#-]+$`)

func oracleConnector(p model.Connection) (driver.Connector, error) {
	dir := oracleDirectory()
	if dir == "" {
		return nil, errOracle
	}
	host, service := p.String("host"), p.String("dbName")
	if !oracleHost.MatchString(host) || !oracleService.MatchString(service) {
		return nil, errors.New("enter an Oracle host and service name")
	}
	if p.String("user") == "" {
		return nil, errors.New("Oracle user is required")
	}
	protocol, security := "TCP", ""
	if p.Bool("useTLS") {
		protocol = "TCPS"
		match := "(SSL_SERVER_DN_MATCH=YES)"
		if p.Bool("sshEnabled") {
			// OCI sees the local end of the tunnel. Match the complete server
			// identity instead of trusting the loopback address.
			dn := strings.TrimSpace(p.String("serverCertDN"))
			if dn == "" || strings.ContainsAny(dn, "()\"\\\r\n\x00") {
				return nil, errors.New("enter the Oracle server certificate DN for TLS over SSH")
			}
			match += `(SSL_SERVER_CERT_DN="` + dn + `")`
		}
		security = "(SECURITY=" + match + ")"
	}
	params, err := godror.ParseDSN("standaloneConnection=1 externalAuth=0")
	if err != nil {
		return nil, err
	}
	params.LibDir = dir
	params.Username = p.String("user")
	params.Password = godror.NewPassword(p.String("password"))
	params.ConnectString = fmt.Sprintf("(DESCRIPTION=(CONNECT_TIMEOUT=15)(RETRY_COUNT=0)(ADDRESS=(PROTOCOL=%s)(HOST=%s)(PORT=%d))(CONNECT_DATA=(SERVICE_NAME=%s))%s)",
		protocol, host, databasePort(p), service, security)
	return godror.NewConnector(params), nil
}
