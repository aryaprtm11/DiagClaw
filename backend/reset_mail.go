package main

import (
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"net"
	"net/smtp"
	"net/textproto"
	"net/url"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func resetMailerFromEnv() (func(string, string) error, error) {
	host := strings.TrimSpace(os.Getenv("DIAGCLAW_SMTP_HOST"))
	if host == "" {
		return nil, nil
	}
	port, err := strconv.Atoi(env("DIAGCLAW_SMTP_PORT", "587"))
	if err != nil || port < 1 || port > 65535 {
		return nil, errors.New("invalid DIAGCLAW_SMTP_PORT")
	}
	from := strings.TrimSpace(os.Getenv("DIAGCLAW_SMTP_FROM"))
	if !validEmail(from) {
		return nil, errors.New("set DIAGCLAW_SMTP_FROM to a sender email address")
	}
	username, password := os.Getenv("DIAGCLAW_SMTP_USER"), os.Getenv("DIAGCLAW_SMTP_PASSWORD")
	if (username == "") != (password == "") {
		return nil, errors.New("set both DIAGCLAW_SMTP_USER and DIAGCLAW_SMTP_PASSWORD")
	}
	// Never build recovery links from a request's Host or forwarded headers.
	origin, err := url.Parse(strings.TrimSpace(os.Getenv("DIAGCLAW_PUBLIC_URL")))
	if err != nil || origin.Hostname() == "" || origin.User != nil || origin.RawQuery != "" ||
		origin.Fragment != "" || (origin.Path != "" && origin.Path != "/") ||
		(origin.Scheme != "https" && !(origin.Scheme == "http" && (origin.Hostname() == "localhost" || net.ParseIP(origin.Hostname()).IsLoopback()))) {
		return nil, errors.New("set DIAGCLAW_PUBLIC_URL to the HTTPS origin of DiagClaw or a local development URL")
	}
	origin.Path = "/reset-password"
	return func(email, token string) error {
		link := *origin
		link.Fragment = "token=" + token
		message := fmt.Sprintf("From: DiagClaw <%s>\r\nTo: %s\r\nSubject: Reset your DiagClaw password\r\n"+
			"Date: %s\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n"+
			"Use this link to choose a new password for DiagClaw:\r\n\r\n%s\r\n\r\n"+
			"This link expires in %d minutes and can only be used once.\r\n"+
			"If you did not request a password reset, you can ignore this email.\r\n",
			from, email, time.Now().Format(time.RFC1123Z), link.String(), int(resetLifetime.Minutes()))
		return sendMail(host, port, origin.Hostname(), username, password, from, email, message)
	}, nil
}

type smtpFailure struct {
	stage string
	cause error
}

func (e *smtpFailure) Error() string {
	return "stage=" + e.stage + " " + smtpReason(e.cause)
}

// SMTP replies can echo addresses, message contents or credentials. Only log
// the operation we performed, a fixed category and numeric SMTP reply codes.
func mailDiagnostic(err error) string {
	var failure *smtpFailure
	if errors.As(err, &failure) {
		return failure.Error()
	}
	return "stage=unknown " + smtpReason(err)
}

func smtpReason(err error) string {
	var reply *textproto.Error
	var dns *net.DNSError
	var timeout net.Error
	var hostname x509.HostnameError
	var authority x509.UnknownAuthorityError
	var invalid x509.CertificateInvalidError
	var handshake tls.RecordHeaderError
	switch {
	case errors.As(err, &reply):
		return "smtp_code=" + strconv.Itoa(reply.Code)
	case errors.As(err, &dns):
		if dns.IsTimeout {
			return "reason=dns_timeout"
		}
		return "reason=dns_lookup_failed"
	case errors.As(err, &timeout) && timeout.Timeout():
		return "reason=timeout"
	case errors.Is(err, syscall.ECONNREFUSED):
		return "reason=connection_refused"
	case errors.Is(err, syscall.ECONNRESET), errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF):
		return "reason=connection_closed"
	case errors.As(err, &hostname):
		return "reason=tls_hostname_mismatch"
	case errors.As(err, &authority):
		return "reason=tls_unknown_authority"
	case errors.As(err, &invalid):
		return "reason=tls_invalid_certificate"
	case errors.As(err, &handshake):
		return "reason=tls_invalid_record"
	default:
		return "reason=unknown"
	}
}

func sendMail(host string, port int, helloName, username, password, from, recipient, message string) error {
	conn, err := net.DialTimeout("tcp", net.JoinHostPort(host, strconv.Itoa(port)), 5*time.Second)
	if err != nil {
		return &smtpFailure{"connect", err}
	}
	defer conn.Close()
	// A slow greeting must not consume the TLS or message delivery budget.
	deadline := func(timeout time.Duration) error {
		if err := conn.SetDeadline(time.Now().Add(timeout)); err != nil {
			return &smtpFailure{"deadline", err}
		}
		return nil
	}
	const tlsTimeout = 30 * time.Second
	const smtpTimeout = 15 * time.Second
	config := &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}
	if port == 465 {
		if err := deadline(tlsTimeout); err != nil {
			return err
		}
		secure := tls.Client(conn, config)
		if err := secure.Handshake(); err != nil {
			return &smtpFailure{"tls", err}
		}
		conn = secure
	}
	if err := deadline(smtpTimeout); err != nil {
		return err
	}
	client, err := smtp.NewClient(conn, host)
	if err != nil {
		return &smtpFailure{"greeting", err}
	}
	defer client.Close()
	if err := deadline(smtpTimeout); err != nil {
		return err
	}
	if err := client.Hello(helloName); err != nil {
		return &smtpFailure{"hello", err}
	}
	// Allow an unauthenticated mail catcher only on a literal loopback address.
	if port != 465 && (username != "" || !net.ParseIP(host).IsLoopback()) {
		if err := deadline(tlsTimeout); err != nil {
			return err
		}
		if err := client.StartTLS(config); err != nil {
			// net/smtp also sends a fresh EHLO over the upgraded connection.
			if state, upgraded := client.TLSConnectionState(); upgraded {
				if !state.HandshakeComplete {
					return &smtpFailure{"tls_handshake", err}
				}
				return &smtpFailure{"hello_after_tls", err}
			}
			return &smtpFailure{"starttls", err}
		}
	}
	if err := deadline(smtpTimeout); err != nil {
		return err
	}
	if username != "" {
		if err := client.Auth(smtp.PlainAuth("", username, password, host)); err != nil {
			return &smtpFailure{"auth", err}
		}
	}
	if err := client.Mail(from); err != nil {
		return &smtpFailure{"sender", err}
	}
	if err := client.Rcpt(recipient); err != nil {
		return &smtpFailure{"recipient", err}
	}
	out, err := client.Data()
	if err != nil {
		return &smtpFailure{"data", err}
	}
	if _, err := out.Write([]byte(message)); err != nil {
		return &smtpFailure{"write", err}
	}
	if err := out.Close(); err != nil {
		return &smtpFailure{"accept", err}
	}
	// The relay already accepted DATA. A disconnect during QUIT does not undo it.
	_ = client.Quit()
	return nil
}
