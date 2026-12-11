// Copy this test into the pinned Torchwood internal/witness package (see README).
package witness

import (
	"bytes"
	"crypto"
	"crypto/ed25519"
	"crypto/mldsa"
	"encoding/base64"
	"fmt"
	"io"
	"log/slog"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"testing/cryptotest"
	"testing/synctest"

	"filippo.io/torchwood"
	"golang.org/x/mod/sumdb/note"
	"golang.org/x/mod/sumdb/tlog"
)

// Observe exactly the bytes Torchwood passes to an actual Go ML-DSA key.
type recordingKey struct {
	crypto.Signer
	message []byte
}

func (r *recordingKey) Sign(rand io.Reader, msg []byte, opts crypto.SignerOpts) ([]byte, error) {
	r.message = bytes.Clone(msg)
	return r.Signer.Sign(rand, msg, opts)
}

func TestSafeVoteExchange(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		cryptotest.SetGlobalRandom(t, 123)
		check := func(err error) {
			t.Helper()
			if err != nil {
				t.Fatal(err)
			}
		}
		const origin, cosigner = "log.example/test", "witness.example/test"
		sk, vk, err := note.GenerateKey(bytes.NewReader(make([]byte, 32)), origin)
		check(err)
		logKey, err := note.NewSigner(sk)
		check(err)
		pq, err := mldsa.NewPrivateKey(mldsa.MLDSA44(), bytes.Repeat([]byte{42}, 32))
		check(err)
		key := &recordingKey{Signer: pq}
		w, err := NewWitness(":memory:", cosigner, []crypto.Signer{key}, slog.New(slog.NewTextHandler(io.Discard, nil)))
		check(err)
		defer w.Close()
		l := tlog.RecordHash([]byte("public fixture A"))
		r := tlog.RecordHash([]byte("public fixture B"))
		check(sqlitexExec(w.db, "INSERT INTO log (origin, tree_size, tree_hash) VALUES (?, 1, ?)", nil, origin, l.String()))
		check(sqlitexExec(w.db, "INSERT INTO key (origin, key) VALUES (?, ?)", nil, origin, vk))
		body, err := note.Sign(&note.Note{Text: fmt.Sprintf("%s\n2\n%s\n", origin, tlog.NodeHash(l, r))}, logKey)
		check(err)
		request := fmt.Sprintf("old 1\n%s\n\n%s", r, body)
		post := func(b string) *httptest.ResponseRecorder {
			rec := httptest.NewRecorder()
			w.ServeHTTP(rec, httptest.NewRequest("POST", "/add-checkpoint", strings.NewReader(b)))
			return rec
		}
		if rec := post(strings.Replace(request, r.String(), l.String(), 1)); rec.Code != 422 {
			t.Fatal(rec)
		}
		rec := post(request)
		if rec.Code != 200 {
			t.Fatal(rec)
		}
		reply := rec.Body.String()
		conflict := post(request)
		if conflict.Code != 409 || conflict.Header().Get("Content-Type") != "text/x.tlog.size" || conflict.Body.String() != "2\n" {
			t.Fatal(conflict)
		}
		wk := w.signers[0].Verifier().String()
		second, err := torchwood.NewCosignatureSigner("audit.example/test", ed25519.NewKeyFromSeed(bytes.Repeat([]byte{73}, 32)))
		check(err)
		policy := fmt.Sprintf("log %s\nwitness office %s\nwitness audit %s\ngroup regional 2 office audit\ngroup quorum-group 1 regional\nquorum quorum-group\n", vk, wk, second.Verifier().String())
		p, err := torchwood.ParsePolicy([]byte(policy))
		check(err)
		partial := append(bytes.Clone(body), []byte(reply)...)
		logV, err := note.NewVerifier(vk)
		check(err)
		cosigned, err := note.Open(partial, note.VerifierList(logV, w.signers[0].Verifier()))
		check(err)
		signed, err := note.Sign(cosigned, second)
		check(err)
		proof := func(s []byte, h tlog.Hash) []byte {
			return torchwood.FormatProofWithExtraData(0, []byte("untrusted context"), tlog.RecordProof{h}, s)
		}
		full := proof(signed, r)
		check(torchwood.VerifyProof(p, l, full))
		for _, bad := range [][]byte{proof(body, r), proof(partial, r), proof(signed, l)} {
			if torchwood.VerifyProof(p, l, bad) == nil {
				t.Fatal("accepted invalid proof or unmet quorum")
			}
		}
		// Proof bytes are retained as well as the HTTP exchange to independently
		// exercise Lean's writers; no fixture input is produced by SafeVote.
		dir := os.Getenv("SV_FIXTURES")
		if dir == "" {
			t.Fatal("set SV_FIXTURES to an existing output directory")
		}
		encoded := func(b []byte) []byte { return []byte(base64.StdEncoding.EncodeToString(b) + "\n") }
		checkpointMessage := encoded(key.message)
		raw, err := w.signers[0].SignSubtreeRaw(origin, 1, 2, r)
		check(err)
		verify := w.signers[0].Verifier().VerifySubtreeRaw
		if !verify(origin, 1, 2, r, raw) || verify(origin, 1, 2, l, raw) {
			t.Fatal("subtree verdict")
		}
		for name, data := range map[string][]byte{
			"request": []byte(request), "reply": []byte(reply), "policy": []byte(policy), "proof": full,
			"subtree-base64": checkpointMessage, "nonroot-base64": encoded(key.message),
			"nonroot-signature": encoded(raw),
		} {
			check(os.WriteFile(dir+"/"+name+".txt", data, 0644))
		}
	})
}
