package main

import (
	"bufio"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/textproto"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestMailDiagnostic(t *testing.T) {
	const private = "owner@example.com password secret #token=secret\r\nfake log"
	for _, test := range []struct {
		err  error
		want string
	}{
		{errors.New(private), "stage=unknown reason=unknown"},
		{&smtpFailure{"auth", &textproto.Error{Code: 535, Msg: private}}, "stage=auth smtp_code=535"},
		{&smtpFailure{"connect", &net.DNSError{Name: private}}, "stage=connect reason=dns_lookup_failed"},
		{&smtpFailure{"connect", &net.OpError{Err: syscall.ECONNREFUSED}}, "stage=connect reason=connection_refused"},
		{&smtpFailure{"starttls", &tls.CertificateVerificationError{Err: x509.HostnameError{Host: private}}}, "stage=starttls reason=tls_hostname_mismatch"},
		{&smtpFailure{"tls", x509.UnknownAuthorityError{}}, "stage=tls reason=tls_unknown_authority"},
		{&smtpFailure{"write", errors.New(private)}, "stage=write reason=unknown"},
	} {
		if got := mailDiagnostic(test.err); got != test.want {
			t.Errorf("got %q, want %q", got, test.want)
		}
	}
}

func TestResetSMTPDelivery(t *testing.T) {
	for _, test := range []struct{ name, recipientReply, want string }{
		{"rejected recipient", "550 blocked owner@example.com", "stage=recipient smtp_code=550"},
		{"disconnect after acceptance", "250 OK", ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			listener, err := net.Listen("tcp", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			defer listener.Close()
			done := make(chan error, 1)
			go func() {
				conn, err := listener.Accept()
				if err != nil {
					done <- err
					return
				}
				defer conn.Close()
				conn.SetDeadline(time.Now().Add(5 * time.Second))
				reader := bufio.NewReader(conn)
				fmt.Fprint(conn, "220 test.local\r\n")
				for _, step := range []struct{ prefix, reply string }{
					{"EHLO ", "250 test.local"},
					{"MAIL FROM:", "250 OK"},
					{"RCPT TO:", test.recipientReply},
					{"DATA", "354 send message"},
					{"Test message", ""},
					{".", "250 accepted"},
				} {
					line, err := reader.ReadString('\n')
					if err != nil || !strings.HasPrefix(line, step.prefix) {
						done <- fmt.Errorf("expected %q, got %q (%v)", step.prefix, line, err)
						return
					}
					if step.reply != "" {
						fmt.Fprint(conn, step.reply+"\r\n")
					}
					if strings.HasPrefix(step.reply, "550") {
						break
					}
				}
				done <- nil
			}()
			err = sendMail("127.0.0.1", listener.Addr().(*net.TCPAddr).Port, "", "", "sender@example.com", "owner@example.com", "Test message\r\n")
			if serverErr := <-done; serverErr != nil {
				t.Fatal(serverErr)
			}
			if test.want == "" && err != nil || test.want != "" && (err == nil || mailDiagnostic(err) != test.want) {
				t.Fatalf("delivery returned %v, expected %q", err, test.want)
			}
		})
	}
}
