package main

import (
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"log"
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

type smtpEndpoint struct {
	host   string
	port   int
	origin *url.URL
}

func smtpEndpointFromEnv() (*smtpEndpoint, error) {
	host := strings.TrimSpace(os.Getenv("DIAGCLAW_SMTP_HOST"))
	if host == "" {
		return nil, nil
	}
	port, err := strconv.Atoi(env("DIAGCLAW_SMTP_PORT", "587"))
	if err != nil || port < 1 || port > 65535 {
		return nil, errors.New("invalid DIAGCLAW_SMTP_PORT")
	}
	// Never build recovery links from a request's Host or forwarded headers.
	origin, err := url.Parse(strings.TrimSpace(os.Getenv("DIAGCLAW_PUBLIC_URL")))
	if err != nil || origin.Hostname() == "" || origin.User != nil || origin.RawQuery != "" ||
		origin.Fragment != "" || (origin.Path != "" && origin.Path != "/") ||
		(origin.Scheme != "https" && !(origin.Scheme == "http" && (origin.Hostname() == "localhost" || net.ParseIP(origin.Hostname()).IsLoopback()))) {
		return nil, errors.New("set DIAGCLAW_PUBLIC_URL to the HTTPS origin of DiagClaw or a local development URL")
	}
	origin.Path = "/reset-password"
	return &smtpEndpoint{host: host, port: port, origin: origin}, nil
}

func checkSMTPConnection() error {
	server, err := smtpEndpointFromEnv()
	if err != nil {
		return err
	}
	if server == nil {
		return errors.New("set DIAGCLAW_SMTP_HOST to the SMTP server hostname")
	}
	start := time.Now()
	log.Printf("Checking SMTP port %d without AUTH or email delivery", server.port)
	err = server.withClient(os.Getenv("DIAGCLAW_SMTP_USER") != "", func(client *smtp.Client) error {
		transport := "local plaintext"
		if state, ok := client.TLSConnectionState(); ok {
			transport = tls.VersionName(state.Version)
		}
		log.Printf("SMTP ready (%s) in %s", transport, time.Since(start).Round(time.Millisecond))
		return nil
	})
	if err != nil {
		return fmt.Errorf("SMTP check failed after %s: %s", time.Since(start).Round(time.Millisecond), mailDiagnostic(err))
	}
	return nil
}

func resetMailerFromEnv() (func(string, string) error, error) {
	server, err := smtpEndpointFromEnv()
	if err != nil || server == nil {
		return nil, err
	}
	from := strings.TrimSpace(os.Getenv("DIAGCLAW_SMTP_FROM"))
	if !validEmail(from) {
		return nil, errors.New("set DIAGCLAW_SMTP_FROM to a sender email address")
	}
	username, password := os.Getenv("DIAGCLAW_SMTP_USER"), os.Getenv("DIAGCLAW_SMTP_PASSWORD")
	if (username == "") != (password == "") {
		return nil, errors.New("set both DIAGCLAW_SMTP_USER and DIAGCLAW_SMTP_PASSWORD")
	}
	return func(email, token string) error {
		link := *server.origin
		link.Fragment = "token=" + token
		message, err := resetMessage(from, email, link.String())
		if err != nil {
			return &smtpFailure{"compose", err}
		}
		return server.sendMail(username, password, from, email, message)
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

func (s *smtpEndpoint) withClient(authenticated bool, use func(*smtp.Client) error) error {
	host, port := s.host, s.port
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
	if err := client.Hello(s.origin.Hostname()); err != nil {
		return &smtpFailure{"hello", err}
	}
	// Allow an unauthenticated mail catcher only on a literal loopback address.
	if port != 465 && (authenticated || !net.ParseIP(host).IsLoopback()) {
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
	if err := use(client); err != nil {
		return err
	}
	// The relay already accepted DATA. A disconnect during QUIT does not undo it.
	_ = client.Quit()
	return nil
}

func (s *smtpEndpoint) sendMail(username, password, from, recipient, message string) error {
	return s.withClient(username != "", func(client *smtp.Client) error {
		if username != "" {
			if err := client.Auth(smtp.PlainAuth("", username, password, s.host)); err != nil {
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
		return nil
	})
}
