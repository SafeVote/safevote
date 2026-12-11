// A one-use, two-guardian test-profile ceremony. The caller controls the local
// checker installation, original private folder, reviewed pins and both keys.
package guardiantransport

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
)

// Review comes from the guardian’s independent review of the published exchange.
type Review struct {
	Definition, GuardianRecord [32]byte
	Index                      int
}

type SignedRow struct{ Entry, Body []byte }

type Exchange struct {
	Definition []byte
	Rows       [4]SignedRow // commit 1, commit 2, share 1→2, share 2→1
	Incoming   []byte
}

// FinalSigner is the local record key restricted to the ceremony-final context.
type FinalSigner interface {
	PublicKey() []byte
	SignFinal(definition [32]byte, message []byte) ([]byte, error)
}

var errApproval = errors.New("guardian approval unavailable")

func syncDirectory(path string) error {
	d, err := os.Open(path)
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}

func marker(dir, name string, data []byte) error {
	f, err := os.OpenFile(filepath.Join(dir, name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer f.Close()
	if _, err := f.Write(data); err != nil {
		return err
	}
	if err := f.Sync(); err != nil {
		return err
	}
	return syncDirectory(dir)
}

func scope(review Review, transport, record []byte) ([]byte, error) {
	if (review.Index != 1 && review.Index != 2) || len(record) != 2097 || ValidatePublicKey(transport) != nil {
		return nil, errApproval
	}
	return fmt.Appendf(nil, "guardian-review-v1\n%d\n%x\n%x\n%x\n%x\n", review.Index, review.Definition, review.GuardianRecord, sha256.Sum256(transport), sha256.Sum256(record)), nil
}

// ProvisionReview creates a fresh local session. Its parent directory must be
// private and durable. A failed provision requires operator review.
func ProvisionReview(dir string, review Review, transport, record []byte) error {
	data, err := scope(review, transport, record)
	if err != nil {
		return err
	}
	if err := os.Mkdir(dir, 0700); err != nil {
		return err
	}
	if err := marker(dir, "scope", data); err != nil {
		return err
	}
	return syncDirectory(filepath.Dir(dir))
}

func claim(dir string, review Review, transport, record []byte) error {
	want, err := scope(review, transport, record)
	if err != nil {
		return err
	}
	if _, err := os.Lstat(filepath.Join(dir, "outcome")); !os.IsNotExist(err) {
		return errApproval
	}
	folder, err := os.Lstat(dir)
	if err != nil || !folder.IsDir() || folder.Mode().Perm()&0077 != 0 {
		return errApproval
	}
	scopePath := filepath.Join(dir, "scope")
	file, err := os.Lstat(scopePath)
	if err != nil || !file.Mode().IsRegular() || file.Mode().Perm()&0077 != 0 || file.Size() != int64(len(want)) {
		return errApproval
	}
	actual, err := os.ReadFile(scopePath)
	if err != nil || !bytes.Equal(actual, want) {
		return errApproval
	}
	return marker(dir, "claimed", []byte("spent\n"))
}

// AbandonReview permanently consumes a still-unused local attempt.
func AbandonReview(dir string, review Review, transport, record []byte) error {
	if err := claim(dir, review, transport, record); err != nil {
		return err
	}
	return marker(dir, "outcome", []byte("abandoned\n"))
}

// ApproveFinal runs the independently installed Lean rehearsal executable on the holder. Nothing is signed after a failed private check.
// A crash after claiming the attempt permanently prevents another signature.
func (r *Recipient) ApproveFinal(ctx context.Context, checker, dir string, review Review, e Exchange, self []byte, signer FinalSigner) (final *SignedRow, failure error) {
	public := bytes.Clone(signer.PublicKey())
	if err := claim(dir, review, r.PublicKey(), public); err != nil {
		return nil, err
	}
	outcome := "abandoned"
	defer func() {
		if err := marker(dir, "outcome", []byte(outcome+"\n")); err != nil {
			final = nil
			failure = errApproval
		}
	}()
	if len(e.Definition) == 0 || len(e.Definition) > 1<<20 || len(e.Incoming) > 1<<20 || len(self) != 32 {
		return nil, errApproval
	}
	for _, row := range e.Rows {
		if len(row.Entry) > 65535 || len(row.Body) > 1<<20 {
			return nil, errApproval
		}
	}
	childCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	cmd := exec.CommandContext(childCtx, checker, strconv.Itoa(review.Index))
	in, err := cmd.StdinPipe()
	if err != nil {
		return nil, errApproval
	}
	defer in.Close()
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, errApproval
	}
	if err := cmd.Start(); err != nil {
		return nil, errApproval
	}
	defer func() {
		if cmd.ProcessState == nil {
			cancel()
			_ = cmd.Wait()
		}
	}()
	write := func(fields ...[]byte) error {
		for _, b := range fields {
			encoder := base64.NewEncoder(base64.StdEncoding, in)
			if _, err := encoder.Write(b); err != nil {
				return err
			}
			if err := encoder.Close(); err != nil {
				return err
			}
			if _, err := io.WriteString(in, "\n"); err != nil {
				return err
			}
		}
		return nil
	}
	scan := bufio.NewScanner(out)
	read := func() ([]byte, error) {
		if !scan.Scan() {
			return nil, errApproval
		}
		if scan.Text() == "archive-differs" {
			outcome = "abandoned-archive-differs"
			return nil, errApproval
		}
		b, err := base64.StdEncoding.Strict().DecodeString(scan.Text())
		if err != nil || len(b) == 0 {
			return nil, errApproval
		}
		return b, nil
	}
	if write(review.Definition[:], review.GuardianRecord[:], public, e.Definition) != nil {
		return nil, errApproval
	}
	for _, row := range e.Rows {
		if write(row.Entry, row.Body) != nil {
			return nil, errApproval
		}
	}
	packet := bytes.Clone(e.Incoming)
	if write(packet) != nil {
		return nil, errApproval
	}
	key, err := read()
	if err != nil {
		return nil, err
	}
	info, err := read()
	if err != nil {
		return nil, err
	}
	outcome = "abandoned-archive-matches"
	opened, err := r.Open(key, info, packet)
	if err != nil {
		return nil, errApproval
	}
	defer clear(opened)
	if write(opened, self) != nil {
		return nil, errApproval
	}
	message, err := read()
	if err != nil || ctx.Err() != nil {
		return nil, errApproval
	}
	outcome = "signing-outcome-unknown"
	sig, err := signer.SignFinal(review.Definition, message)
	if err != nil || len(sig) != 19629 {
		return nil, errApproval
	}
	if write(sig) != nil {
		return nil, errApproval
	}
	in.Close()
	entry, err := read()
	if err != nil {
		return nil, err
	}
	body, err := read()
	if err != nil {
		return nil, err
	}
	if scan.Scan() || scan.Err() != nil || cmd.Wait() != nil {
		return nil, errApproval
	}
	outcome = "approved"
	return &SignedRow{entry, body}, nil
}
