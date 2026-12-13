// Deterministic public conformance fixtures only. All input keys are synthetic.
#include <stdio.h>
#include <string.h>
#include <openssl/bn.h>
#include <openssl/core_names.h>
#include <openssl/crypto.h>
#include <openssl/ec.h>
#include <openssl/evp.h>
#include <openssl/obj_mac.h>
#include <openssl/param_build.h>

enum {
    ML_PUBLIC = 1952, EC_PUBLIC = 97, SLH_PUBLIC = 48,
    ML_SIGNATURE = 3309, EC_SIGNATURE = 96, SLH_SIGNATURE = 16224
};

static EVP_PKEY *seed_key(const char *algorithm, unsigned char *seed, size_t len)
{
    EVP_PKEY_CTX *ctx = EVP_PKEY_CTX_new_from_name(NULL, algorithm, NULL);
    EVP_PKEY *key = NULL;
    OSSL_PARAM params[] = {
        OSSL_PARAM_construct_octet_string("seed", seed, len),
        OSSL_PARAM_construct_end()
    };
    if (ctx == NULL || EVP_PKEY_keygen_init(ctx) <= 0 ||
        EVP_PKEY_CTX_set_params(ctx, params) <= 0 || EVP_PKEY_generate(ctx, &key) <= 0) {
        EVP_PKEY_free(key);
        key = NULL;
    }
    EVP_PKEY_CTX_free(ctx);
    return key;
}

static EVP_PKEY *curve_key(const unsigned char scalar[48], unsigned char pub[EC_PUBLIC])
{
    BIGNUM *x = BN_bin2bn(scalar, 48, NULL);
    EC_GROUP *group = EC_GROUP_new_by_curve_name(NID_secp384r1);
    EC_POINT *point = group == NULL ? NULL : EC_POINT_new(group);
    OSSL_PARAM_BLD *builder = OSSL_PARAM_BLD_new();
    EVP_PKEY_CTX *ctx = EVP_PKEY_CTX_new_from_name(NULL, "EC", NULL);
    OSSL_PARAM *params = NULL;
    EVP_PKEY *key = NULL;
    if (x == NULL || point == NULL || builder == NULL || ctx == NULL ||
        BN_is_zero(x) || BN_cmp(x, EC_GROUP_get0_order(group)) >= 0 ||
        !EC_POINT_mul(group, point, x, NULL, NULL, NULL) ||
        EC_POINT_point2oct(group, point, POINT_CONVERSION_UNCOMPRESSED,
                           pub, EC_PUBLIC, NULL) != EC_PUBLIC ||
        !OSSL_PARAM_BLD_push_utf8_string(builder, OSSL_PKEY_PARAM_GROUP_NAME, "secp384r1", 0) ||
        !OSSL_PARAM_BLD_push_BN(builder, OSSL_PKEY_PARAM_PRIV_KEY, x) ||
        !OSSL_PARAM_BLD_push_octet_string(builder, OSSL_PKEY_PARAM_PUB_KEY, pub, EC_PUBLIC) ||
        (params = OSSL_PARAM_BLD_to_param(builder)) == NULL ||
        EVP_PKEY_fromdata_init(ctx) <= 0 ||
        EVP_PKEY_fromdata(ctx, &key, EVP_PKEY_KEYPAIR, params) <= 0) {
        EVP_PKEY_free(key);
        key = NULL;
    }
    OSSL_PARAM_free(params);
    EVP_PKEY_CTX_free(ctx);
    OSSL_PARAM_BLD_free(builder);
    EC_POINT_free(point);
    EC_GROUP_free(group);
    BN_clear_free(x);
    return key;
}

static int public_bytes(EVP_PKEY *key, unsigned char *result, size_t n)
{
    size_t actual = n;
    return EVP_PKEY_get_raw_public_key(key, result, &actual) > 0 && actual == n;
}

static int pq_sign(EVP_PKEY *key, char *label, const unsigned char *message, size_t len,
                   unsigned char *out, size_t n)
{
    EVP_MD_CTX *ctx = EVP_MD_CTX_new();
    unsigned int deterministic = 1;
    OSSL_PARAM params[] = {
        OSSL_PARAM_construct_uint(OSSL_SIGNATURE_PARAM_DETERMINISTIC, &deterministic),
        OSSL_PARAM_construct_octet_string(OSSL_SIGNATURE_PARAM_CONTEXT_STRING, label, strlen(label)),
        OSSL_PARAM_construct_end()
    };
    size_t actual = n;
    int ok = ctx != NULL && EVP_DigestSignInit_ex(ctx, NULL, NULL, NULL, NULL, key, params) > 0 &&
             EVP_DigestSign(ctx, out, &actual, message, len) > 0 && actual == n;
    EVP_MD_CTX_free(ctx);
    return ok;
}

static int ec_sign(EVP_PKEY *key, const unsigned char *message, size_t len,
                   unsigned char out[EC_SIGNATURE])
{
    EVP_MD_CTX *ctx = EVP_MD_CTX_new();
    unsigned int deterministic = 1;
    OSSL_PARAM params[] = {
        OSSL_PARAM_construct_uint(OSSL_SIGNATURE_PARAM_NONCE_TYPE, &deterministic),
        OSSL_PARAM_construct_end()
    };
    unsigned char der[104];
    size_t size = sizeof der;
    ECDSA_SIG *sig = NULL;
    const unsigned char *ptr = der;
    int ok = ctx != NULL && EVP_DigestSignInit_ex(ctx, NULL, "SHA384", NULL, NULL, key, params) > 0 &&
             EVP_DigestSign(ctx, der, &size, message, len) > 0 &&
             (sig = d2i_ECDSA_SIG(NULL, &ptr, (long)size)) != NULL && ptr == der + size &&
             BN_bn2binpad(ECDSA_SIG_get0_r(sig), out, 48) == 48 &&
             BN_bn2binpad(ECDSA_SIG_get0_s(sig), out + 48, 48) == 48;
    ECDSA_SIG_free(sig);
    EVP_MD_CTX_free(ctx);
    return ok;
}

int main(int argc, char **argv)
{
    if (argc != 3 || (strcmp(argv[1], "row") && strcmp(argv[1], "record")) ||
        (strcmp(argv[2], "public") && strcmp(argv[2], "sign"))) {
        fputs("usage: fixture-openssl row|record public|sign\n", stderr);
        return 1;
    }
    int record = strcmp(argv[1], "record") == 0;
    int signing = strcmp(argv[2], "sign") == 0;
    unsigned char seeds[32 + 48 + 72], message[513], pub[EC_PUBLIC];
    unsigned char output[ML_SIGNATURE + EC_SIGNATURE + SLH_SIGNATURE];
    size_t seed_len = record ? sizeof seeds : 32 + 48;
    EVP_PKEY *ml = NULL, *ec = NULL, *slh = NULL;
    size_t len = 0, out_len = 0;
    int ok = 0;
    if (fread(seeds, 1, seed_len, stdin) != seed_len)
        goto done;
    len = fread(message, 1, sizeof message, stdin);
    if (ferror(stdin) || (signing ? (len == 0 || len > 512) : len != 0))
        goto done;
    ml = seed_key("ML-DSA-65", seeds, 32);
    ec = curve_key(seeds + 32, pub);
    if (record)
        slh = seed_key("SLH-DSA-SHA2-192s", seeds + 80, 72);
    if (!ml || !ec || (record && !slh))
        goto done;
    if (signing) {
        out_len = ML_SIGNATURE + EC_SIGNATURE;
        if (!pq_sign(ml, "COMPSIG-MLDSA65-ECDSA-P384-SHA512", message, len, output, ML_SIGNATURE) ||
            !ec_sign(ec, message, len, output + ML_SIGNATURE))
            goto done;
        if (record) {
            if (!pq_sign(slh, "mldsa65-p384-slh192s", message, len, output + out_len, SLH_SIGNATURE))
                goto done;
            out_len += SLH_SIGNATURE;
        }
    } else {
        out_len = ML_PUBLIC + EC_PUBLIC;
        if (!public_bytes(ml, output, ML_PUBLIC))
            goto done;
        memcpy(output + ML_PUBLIC, pub, EC_PUBLIC);
        if (record) {
            if (!public_bytes(slh, output + out_len, SLH_PUBLIC))
                goto done;
            out_len += SLH_PUBLIC;
        }
    }
    ok = fwrite(output, 1, out_len, stdout) == out_len && fflush(stdout) == 0;
done:
    EVP_PKEY_free(ml);
    EVP_PKEY_free(ec);
    EVP_PKEY_free(slh);
    OPENSSL_cleanse(seeds, sizeof seeds);
    if (!ok)
        fputs("invalid fixture input or signature provider failure\n", stderr);
    return ok ? 0 : 1;
}
