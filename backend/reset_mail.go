package main

import (
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"net/smtp"
	"net/url"
	"os"
	"strconv"
	"strings"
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
		return sendMail(host, port, username, password, from, email, message)
	}, nil
}

func sendMail(host string, port int, username, password, from, recipient, message string) error {
	conn, err := net.DialTimeout("tcp", net.JoinHostPort(host, strconv.Itoa(port)), 5*time.Second)
	if err != nil {
		return err
	}
	defer conn.Close()
	if err := conn.SetDeadline(time.Now().Add(15 * time.Second)); err != nil {
		return err
	}
	config := &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}
	if port == 465 {
		conn = tls.Client(conn, config)
	}
	client, err := smtp.NewClient(conn, host)
	if err != nil {
		return err
	}
	defer client.Close()
	// Allow an unauthenticated mail catcher only on a literal loopback address.
	if port != 465 && (username != "" || !net.ParseIP(host).IsLoopback()) {
		if err := client.StartTLS(config); err != nil {
			return err
		}
	}
	if username != "" {
		if err := client.Auth(smtp.PlainAuth("", username, password, host)); err != nil {
			return err
		}
	}
	if err := client.Mail(from); err != nil {
		return err
	}
	if err := client.Rcpt(recipient); err != nil {
		return err
	}
	out, err := client.Data()
	if err != nil {
		return err
	}
	if _, err := out.Write([]byte(message)); err != nil {
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	return client.Quit()
}
