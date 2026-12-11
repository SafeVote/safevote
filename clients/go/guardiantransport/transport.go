// Package guardiantransport supplies the base-mode HPKE operation of §9.3.
// The caller must obtain the recipient public key, info, and exact packet from
// checked ceremony rows and check the resulting scalar against the commitments.
package guardiantransport

import (
	"bytes"
	"crypto/hpke"
	"errors"
)

var errShare = errors.New("invalid guardian share")

// Recipient holds one ephemeral ceremony private key. Its public serialization
// can be placed in a ceremony-commit. The private key is never exported.
type Recipient struct{ key hpke.PrivateKey }

func Generate() (*Recipient, error) {
	k, err := hpke.MLKEM1024P384().GenerateKey()
	if err != nil {
		return nil, err
	}
	return &Recipient{k}, nil
}

func (r *Recipient) PublicKey() []byte { return r.key.PublicKey().Bytes() }

// ValidatePublicKey checks both the ML-KEM-1024 encoding and the P-384 point.
func ValidatePublicKey(public []byte) error {
	_, err := hpke.MLKEM1024P384().NewPublicKey(public)
	return err
}

// Seal wraps an int4096 share with empty AAD and the supplied §9.3 info.
func Seal(public, info, scalar []byte) ([]byte, error) {
	if len(scalar) != 32 {
		return nil, errShare
	}
	pk, err := hpke.MLKEM1024P384().NewPublicKey(public)
	if err != nil {
		return nil, errShare
	}
	return hpke.Seal(pk, hpke.HKDFSHA384(), hpke.AES256GCM(), info, scalar)
}

// Open accepts the recipient key and info from the checked commitment and the
// 1,713-byte wrapped packet whose digest the sender signed.
func (r *Recipient) Open(public, info, wrapped []byte) ([]byte, error) {
	if len(wrapped) != 1665+32+16 || !bytes.Equal(public, r.PublicKey()) {
		return nil, errShare
	}
	out, err := hpke.Open(r.key, hpke.HKDFSHA384(), hpke.AES256GCM(), info, wrapped)
	if err != nil {
		return nil, errShare
	}
	return out, nil
}
