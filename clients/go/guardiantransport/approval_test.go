package guardiantransport

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const sourceRoot = "../../.."

type testRecordKey struct {
	public []byte
	in     io.Writer
	out    *bufio.Reader
	calls  int
}

func startRecordKey(t *testing.T) *testRecordKey {
	cmd := exec.Command("node", "tests/guardian-final-key.ts")
	cmd.Dir = sourceRoot
	cmd.Stderr = os.Stderr
	in, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		in.Close()
		if err := cmd.Wait(); err != nil {
			t.Error(err)
		}
	})
	key := &testRecordKey{in: in, out: bufio.NewReader(out)}
	key.public, err = key.read()
	if err != nil {
		t.Fatal(err)
	}
	return key
}
func (k *testRecordKey) read() ([]byte, error) {
	line, err := k.out.ReadString('\n')
	if err != nil {
		return nil, err
	}
	return base64.StdEncoding.DecodeString(strings.TrimSuffix(line, "\n"))
}
func (k *testRecordKey) PublicKey() []byte { return k.public }
func (k *testRecordKey) SignFinal(pin [32]byte, msg []byte) ([]byte, error) {
	k.calls++
	if _, err := fmt.Fprintln(k.in, hex.EncodeToString(pin[:]), base64.StdEncoding.EncodeToString(msg)); err != nil {
		return nil, err
	}
	return k.read()
}

type approvalRequest struct {
	Dir      string
	Review   Review
	Exchange Exchange
}
type approvalReply struct {
	Final *SignedRow
	Calls int
}

func runApproval(r *Recipient, k *testRecordKey, q *approvalRequest) approvalReply {
	// Independent private test polynomial, held on the recipient side.
	self := make([]byte, 32)
	self[31] = byte(4 * q.Review.Index)
	before := k.calls
	final, _ := r.ApproveFinal(context.Background(), filepath.Join(sourceRoot, ".lake/build/bin/test-guardian-approval"), q.Dir, q.Review, q.Exchange, self, k)
	return approvalReply{final, k.calls - before}
}
func verifyFinals(t *testing.T, ctx context.Context, first, second *holder, signed, w12, w21, wBad []byte) {
	t.Helper()
	var values [][]byte
	for _, line := range bytes.Fields(signed) {
		b, err := base64.StdEncoding.DecodeString(string(line))
		if err != nil {
			t.Fatal(err)
		}
		values = append(values, b)
	}
	if len(values) != 14 {
		t.Fatalf("expected 14 public fields, got %d", len(values))
	}
	e := Exchange{Definition: values[0]}
	for i := range e.Rows {
		e.Rows[i] = SignedRow{values[2+i*2], values[3+i*2]}
	}
	review := Review{Definition: [32]byte(values[1]), GuardianRecord: [32]byte(values[12])}
	call := func(h *holder, q approvalRequest, provision bool, expected string, wantCalls int) *SignedRow {
		t.Helper()
		if provision {
			if err := ProvisionReview(q.Dir, q.Review, h.public, h.record); err != nil {
				t.Fatal(err)
			}
		}
		if err := h.send.Encode(openRequest{Approval: &q}); err != nil {
			t.Fatal(err)
		}
		var r approvalReply
		if err := h.read.Decode(&r); err != nil {
			t.Fatal(err)
		}
		out, err := os.ReadFile(filepath.Join(q.Dir, "outcome"))
		if err != nil || string(out) != expected+"\n" || r.Calls != wantCalls || ((r.Final != nil) != (wantCalls == 1)) {
			t.Fatalf("outcome %q, calls %d, final %v: %v", out, r.Calls, r.Final != nil, err)
		}
		return r.Final
	}
	dir := func() string { return filepath.Join(t.TempDir(), "attempt") }
	review.Index = 1
	e.Incoming = w21
	q1 := approvalRequest{dir(), review, e}
	f1 := call(first, q1, true, "approved", 1)
	call(first, q1, false, "approved", 0)
	review.Index = 2
	e.Incoming = w12
	q2 := approvalRequest{dir(), review, e}
	f2 := call(second, q2, true, "approved", 1)
	checkReplay := func(finals ...*SignedRow) bool {
		var buf bytes.Buffer
		add := func(b []byte) { fmt.Fprintln(&buf, base64.StdEncoding.EncodeToString(b)) }
		add(e.Definition)
		add(review.Definition[:])
		for _, row := range e.Rows {
			add(row.Entry)
			add(row.Body)
		}
		for _, row := range finals {
			add(row.Entry)
			add(row.Body)
		}
		cmd := exec.CommandContext(ctx, "./.lake/build/bin/test-guardian-transport", "replay")
		cmd.Dir = sourceRoot
		cmd.Stdin = &buf
		output, err := cmd.Output()
		return err == nil && string(output) == base64.StdEncoding.EncodeToString(review.GuardianRecord[:])+"\n"
	}
	if !checkReplay(f1, f2) || checkReplay(f1, f1) || checkReplay(f1) {
		t.Fatal("public ceremony replay accepted the wrong final set or refused both holders")
	}
	review.Index = 2
	changed := e
	changed.Incoming = wBad
	bad := approvalRequest{dir(), review, changed}
	call(second, bad, true, "abandoned-archive-differs", 0)
	bad.Exchange = e
	call(second, bad, false, "abandoned-archive-differs", 0)
	changed.Rows[2] = SignedRow{values[10], values[11]}
	q := approvalRequest{dir(), review, changed}
	call(second, q, true, "abandoned", 0)
	q.Dir = dir()
	q.Review.GuardianRecord = [32]byte(values[13])
	call(second, q, true, "abandoned-archive-matches", 0)
	q.Exchange = e
	call(second, q, false, "abandoned-archive-matches", 0)
	q = q2
	q.Dir = dir()
	if err := ProvisionReview(q.Dir, review, second.public, second.record); err != nil {
		t.Fatal(err)
	}
	if err := AbandonReview(q.Dir, review, second.public, second.record); err != nil {
		t.Fatal(err)
	}
	call(second, q, false, "abandoned", 0)
}

// The holder died after its durable claim. A separate process cannot acquire the
// same claim, even when presented with exactly the original public scope/keys.
func TestInterruptedReview(t *testing.T) {
	dir := os.Getenv("SAFEVOTE_TEST_CLAIM_DIR")
	review := Review{Index: 1}
	record := make([]byte, 2097)
	if dir != "" {
		pub, err := base64.StdEncoding.DecodeString(os.Getenv("SAFEVOTE_TEST_CLAIM_KEY"))
		if err != nil {
			t.Fatal(err)
		}
		if err := claim(dir, review, pub, record); err != nil {
			t.Fatal(err)
		}
		os.Exit(23)
	}
	recipient, err := Generate()
	if err != nil {
		t.Fatal(err)
	}
	pub := recipient.PublicKey()
	dir = filepath.Join(t.TempDir(), "review")
	if err := ProvisionReview(dir, review, pub, record); err != nil {
		t.Fatal(err)
	}
	wrong := review
	wrong.GuardianRecord[0] = 1
	if err := AbandonReview(dir, wrong, pub, record); err == nil {
		t.Fatal("changed review accepted")
	}
	cmd := exec.Command(os.Args[0], "-test.run=^TestInterruptedReview$")
	cmd.Env = append(os.Environ(), "SAFEVOTE_TEST_CLAIM_DIR="+dir, "SAFEVOTE_TEST_CLAIM_KEY="+base64.StdEncoding.EncodeToString(pub))
	if err := cmd.Run(); err == nil || cmd.ProcessState.ExitCode() != 23 {
		t.Fatalf("failed to interrupt after claim: %v", err)
	}
	if err := ProvisionReview(dir, review, pub, record); err == nil {
		t.Fatal("reinitialized")
	}
	if err := AbandonReview(dir, review, pub, record); err == nil {
		t.Fatal("reused")
	}
	if _, err := os.Stat(filepath.Join(dir, "outcome")); !os.IsNotExist(err) {
		t.Fatal("invented a completed outcome")
	}
}
