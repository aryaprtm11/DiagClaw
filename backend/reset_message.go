package main

import (
	_ "embed"
	"encoding/base64"
	"fmt"
	"html/template"
	"mime/multipart"
	"mime/quotedprintable"
	"net/textproto"
	"strings"
	"time"
)

//go:embed email/reset.html
var resetHTML string

//go:embed email/reset-header.jpg
var resetHeader []byte

var resetTemplate = template.Must(template.New("reset").Parse(resetHTML))

// Keep the text version independent of the HTML and its inline artwork.
func resetMessage(from, to, link string) (string, error) {
	var message strings.Builder
	alternatives := multipart.NewWriter(&message)
	fmt.Fprintf(&message, "From: DiagClaw <%s>\r\nTo: %s\r\nSubject: Reset your DiagClaw password\r\n"+
		"Date: %s\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=%q\r\n\r\n",
		from, to, time.Now().Format(time.RFC1123Z), alternatives.Boundary())
	minutes := int(resetLifetime.Minutes())
	plain, err := alternatives.CreatePart(textproto.MIMEHeader{
		"Content-Type":              {"text/plain; charset=utf-8"},
		"Content-Transfer-Encoding": {"quoted-printable"},
	})
	if err != nil {
		return "", err
	}
	text := quotedprintable.NewWriter(plain)
	if _, err := fmt.Fprintf(text, "Reset your DiagClaw password\n\nUse this link within %d minutes. It works only once.\n\n%s\n\n"+
		"If you didn't request a reset, you can ignore this email. Your password will stay the same.\n", minutes, link); err != nil {
		return "", err
	}
	if err := text.Close(); err != nil {
		return "", err
	}

	var rich strings.Builder
	related := multipart.NewWriter(&rich)
	html, err := related.CreatePart(textproto.MIMEHeader{
		"Content-Type":              {"text/html; charset=utf-8"},
		"Content-Transfer-Encoding": {"quoted-printable"},
	})
	if err != nil {
		return "", err
	}
	body := quotedprintable.NewWriter(html)
	if err := resetTemplate.Execute(body, struct {
		Link    string
		Minutes int
	}{link, minutes}); err != nil {
		return "", err
	}
	if err := body.Close(); err != nil {
		return "", err
	}
	image, err := related.CreatePart(textproto.MIMEHeader{
		"Content-Type":              {"image/jpeg"},
		"Content-ID":                {"<reset-header@diagclaw>"},
		"Content-Disposition":       {"inline"},
		"Content-Transfer-Encoding": {"base64"},
	})
	if err != nil {
		return "", err
	}
	encoded := base64.StdEncoding.EncodeToString(resetHeader)
	for len(encoded) > 0 {
		n := min(76, len(encoded))
		if _, err := fmt.Fprint(image, encoded[:n], "\r\n"); err != nil {
			return "", err
		}
		encoded = encoded[n:]
	}
	if err := related.Close(); err != nil {
		return "", err
	}
	part, err := alternatives.CreatePart(textproto.MIMEHeader{
		"Content-Type": {fmt.Sprintf("multipart/related; type=\"text/html\"; boundary=%q", related.Boundary())},
	})
	if err != nil {
		return "", err
	}
	if _, err := fmt.Fprint(part, rich.String()); err != nil {
		return "", err
	}
	if err := alternatives.Close(); err != nil {
		return "", err
	}
	return message.String(), nil
}
