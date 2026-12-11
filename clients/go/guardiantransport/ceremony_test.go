package guardiantransport

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

type openRequest struct{ Public, Info, Wrapped []byte }

// Each child generates its own key and exits on EOF. The test coordinator
// receives the public key and synthetic openings, never either private key.
func TestGuardianProcess(t *testing.T) {
	if os.Getenv("SAFEVOTE_SYNTHETIC_GUARDIAN") != "1" {
		t.Skip("child of signed rehearsal")
	}
	recipient, err := Generate()
	if err != nil {
		t.Fatal(err)
	}
	send, read := json.NewEncoder(os.Stdout), json.NewDecoder(os.Stdin)
	if err := send.Encode(recipient.PublicKey()); err != nil {
		t.Fatal(err)
	}
	for {
		var q openRequest
		if err := read.Decode(&q); errors.Is(err, io.EOF) {
			break
		} else if err != nil {
			t.Fatal(err)
		}
		opened, _ := recipient.Open(q.Public, q.Info, q.Wrapped)
		if err := send.Encode(opened); err != nil {
			t.Fatal(err)
		}
	}
}

type holder struct {
	public []byte
	send   *json.Encoder
	read   *json.Decoder
}

func startHolder(t *testing.T, ctx context.Context) *holder {
	t.Helper()
	cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestGuardianProcess$")
	cmd.Env = append(os.Environ(), "SAFEVOTE_SYNTHETIC_GUARDIAN=1")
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
	h := &holder{send: json.NewEncoder(in), read: json.NewDecoder(out)}
	if err = h.read.Decode(&h.public); err != nil {
		t.Fatal(err)
	}
	if err = ValidatePublicKey(h.public); err != nil {
		t.Fatal(err)
	}
	return h
}
func (h *holder) open(t *testing.T, public, info, packet []byte) []byte {
	t.Helper()
	if err := h.send.Encode(openRequest{public, info, packet}); err != nil {
		t.Fatal(err)
	}
	var result []byte
	if err := h.read.Decode(&result); err != nil {
		t.Fatal(err)
	}
	return result
}

func TestSignedCeremony(t *testing.T) {
	// Running this explicitly requires Node 24, Lake and a built Lean core.
	if os.Getenv("SAFEVOTE_TEST_GUARDIAN_EXCHANGE") != "1" {
		t.Skip("set SAFEVOTE_TEST_GUARDIAN_EXCHANGE=1 for the signed Lean rehearsal")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	t.Cleanup(cancel)
	first, second := startHolder(t, ctx), startHolder(t, ctx)
	if bytes.Equal(first.public, second.public) {
		t.Fatal("shared transport key")
	}
	root := filepath.Join("..", "..", "..")
	rows := exec.CommandContext(ctx, "node", "tests/generate-views.ts", "--guardian-transport")
	rows.Dir = root
	rows.Stderr = os.Stderr
	in, err := rows.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	out, err := rows.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = rows.Start(); err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	reader := bufio.NewReader(out)
	readInfo := func() []byte {
		line, err := reader.ReadString('\n')
		if err != nil {
			t.Fatal(err)
		}
		info, err := base64.StdEncoding.DecodeString(line)
		if err != nil {
			t.Fatal(err)
		}
		return info
	}
	info12, info21 := readInfo(), readInfo()
	wrap := func(key, info []byte, n byte) []byte {
		scalar := make([]byte, 32)
		scalar[31] = n
		result, err := Seal(key, info, scalar)
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	w12, w21, wBad := wrap(second.public, info12, 5), wrap(first.public, info21, 6), wrap(second.public, info12, 7)
	lines := func(fields ...[]byte) []byte {
		var b bytes.Buffer
		for _, f := range fields {
			b.WriteString(base64.StdEncoding.EncodeToString(f))
			b.WriteByte('\n')
		}
		return b.Bytes()
	}
	if _, err = in.Write(lines(first.public, second.public, w12, w21, wBad)); err != nil {
		t.Fatal(err)
	}
	in.Close()
	signed, err := io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	if err = rows.Wait(); err != nil {
		t.Fatal(err)
	}
	publicEvidence := append(signed, lines(first.public, second.public, info12, info21, w12, w21, wBad)...)
	lean := func(input []byte, mode ...string) []byte {
		t.Helper()
		args := []string{"env", "lean", "-DwarningAsError=true", "--run", "tests/GuardianTransport.lean"}
		cmd := exec.CommandContext(ctx, "lake", append(args, mode...)...)
		cmd.Dir = root
		cmd.Stdin = bytes.NewReader(input)
		output, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("Lean: %v: %s", err, output)
		}
		return output
	}
	checked := bytes.Fields(lean(publicEvidence, "prepare"))
	if len(checked) != 9 {
		t.Fatal("incomplete authenticated requests")
	}
	var openings [][]byte
	for i, h := range []*holder{second, first, second} {
		request := make([][]byte, 3)
		for j := range request {
			field, err := base64.StdEncoding.DecodeString(string(checked[3*i+j]))
			if err != nil {
				t.Fatal(err)
			}
			request[j] = field
		}
		result := h.open(t, request[0], request[1], request[2])
		if len(result) != 32 {
			t.Fatalf("authenticated request %d did not open", i)
		}
		openings = append(openings, result)
	}
	changed := bytes.Clone(w12)
	changed[len(changed)-1] ^= 1
	changedElection := bytes.Clone(info12)
	changedElection[len(changedElection)-3] ^= 1
	for _, q := range []openRequest{{second.public, info21, w12}, {second.public, changedElection, w12},
		{first.public, info12, w12}, {second.public, info12, changed}, {second.public, info12, w12[:1665]}} {
		if second.open(t, q.Public, q.Info, q.Wrapped) != nil {
			t.Fatal("changed request opened")
		}
	}
	if first.open(t, first.public, info12, w12) != nil {
		t.Fatal("other private key opened share")
	}
	if got := lean(append(publicEvidence, lines(openings...)...)); string(got) != "Verified both guardian openings.\n" {
		t.Fatalf("unexpected result: %s", got)
	}
}
