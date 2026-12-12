/* helmstudio's patch, not upstream h3.c (VERSION, patches/h3-int8.diff):
 * `h3 --save-int8 SRC -o OUT` (h3_int8.h). File format (docs/plan/
 * 71-int8-on-disk.md §2): the BF16 names, each quantized Linear's X.weight
 * I8 with X.weight_scale F32 (weight = q * scale per row), __metadata__
 * helm_int8 "1" and quantizer "h3-gpu". Each shard is written to a .part
 * file and renamed once complete. */
#include "h3_int8.h"

#include "h3_gpu.h"
#include "h3_weights.h"

#include <errno.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>

static void fail(char *error, size_t error_size, const char *format, ...) {
    if (!error || !error_size) return;
    va_list arguments;
    va_start(arguments, format);
    vsnprintf(error, error_size, format, arguments);
    va_end(arguments);
}

static int core_linear(const char *name) {
    static const char *tails[] = {"attn.qkv_proj.weight",
                                  "attn.out_proj.weight", "mlp.fc1.weight",
                                  "mlp.fc2.weight"};
    unsigned block;
    char tail[64];
    if (strncmp(name, "blocks.", 7) ||
        sscanf(name + 7, "%u.%63s", &block, tail) != 2) return 0;
    for (size_t i = 0; i < sizeof(tails) / sizeof(*tails); i++)
        if (!strcmp(tail, tails[i])) return 1;
    return 0;
}

typedef struct {
    const h3_st_tensor *tensor;
    int quantized;
} entry;

static int by_offset(const void *left, const void *right) {
    const entry *a = left, *b = right;
    return a->tensor->data_begin < b->tensor->data_begin ? -1 :
           a->tensor->data_begin > b->tensor->data_begin;
}

/* A growable string. */
typedef struct {
    char *text;
    size_t length, capacity;
    int failed;
} text;

static void put(text *t, const char *format, ...) {
    if (t->failed) return;
    for (;;) {
        va_list arguments;
        va_start(arguments, format);
        int n = vsnprintf(t->text ? t->text + t->length : NULL,
                          t->text ? t->capacity - t->length : 0, format,
                          arguments);
        va_end(arguments);
        if (n < 0) {
            t->failed = 1;
            return;
        }
        if (t->text && t->length + (size_t)n < t->capacity) {
            t->length += (size_t)n;
            return;
        }
        size_t next = (t->capacity + (size_t)n + 1) * 2;
        char *grown = realloc(t->text, next);
        if (!grown) {
            t->failed = 1;
            return;
        }
        t->text = grown;
        t->capacity = next;
    }
}

static void put_tensor(text *t, const char *name, const char *suffix,
                       const char *dtype, int ndim, const uint64_t *shape,
                       uint64_t *offset, uint64_t bytes) {
    put(t, ",\"%s%s\":{\"dtype\":\"%s\",\"shape\":[", name, suffix, dtype);
    for (int d = 0; d < ndim; d++)
        put(t, "%s%llu", d ? "," : "", (unsigned long long)shape[d]);
    put(t, "],\"data_offsets\":[%llu,%llu]}", (unsigned long long)*offset,
        (unsigned long long)(*offset + bytes));
    *offset += bytes;
}

static const char *base_name(const char *path) {
    const char *slash = strrchr(path, '/');
    return slash ? slash + 1 : path;
}

static int make_dirs(const char *path) {
    char buffer[1024];
    snprintf(buffer, sizeof(buffer), "%s", path);
    for (char *p = buffer + 1; *p; p++) {
        if (*p != '/') continue;
        *p = '\0';
        if (mkdir(buffer, 0755) && errno != EEXIST) return 0;
        *p = '/';
    }
    return !mkdir(buffer, 0755) || errno == EEXIST;
}

static int copy_file(const char *from, const char *to) {
    FILE *in = fopen(from, "rb"), *out = in ? fopen(to, "wb") : NULL;
    char buffer[65536];
    size_t n;
    int ok = in && out;
    while (ok && (n = fread(buffer, 1, sizeof(buffer), in)) > 0)
        ok = fwrite(buffer, 1, n, out) == n;
    if (in) fclose(in);
    if (out && fclose(out)) ok = 0;
    return ok;
}

static int write_shard(const h3_weight_store *store, h3_gpu *gpu,
                       const h3_st_header *header, const char *output,
                       text *index, uint64_t *total, size_t *quantized,
                       char *error, size_t error_size) {
    entry *entries = calloc(header->tensor_count, sizeof(*entries));
    text json = {0};
    char path[1024], part[1100];
    snprintf(path, sizeof(path), "%s/%s", output, base_name(header->path));
    snprintf(part, sizeof(part), "%s.part", path);
    FILE *out = NULL;
    void *buffer = NULL;
    int ok = 0;
    if (!entries) {
        fail(error, error_size, "out of memory listing %s", header->path);
        return 0;
    }
    for (size_t i = 0; i < header->tensor_count; i++) {
        const h3_st_tensor *t = &header->tensors[i];
        entries[i].tensor = t;
        entries[i].quantized = core_linear(t->name) &&
                               t->dtype == H3_DTYPE_BF16 && t->ndim == 2;
    }
    qsort(entries, header->tensor_count, sizeof(*entries), by_offset);
    put(&json, "{\"__metadata__\":{\"format\":\"pt\",\"helm_int8\":\"1\","
               "\"quantizer\":\"h3-gpu\"}");
    uint64_t offset = 0;
    for (size_t i = 0; i < header->tensor_count; i++) {
        const h3_st_tensor *t = entries[i].tensor;
        const char *shard = base_name(header->path);
        if (entries[i].quantized) {
            put_tensor(&json, t->name, "", "I8", 2, t->shape, &offset,
                       t->shape[0] * t->shape[1]);
            put_tensor(&json, t->name, "_scale", "F32", 1, t->shape, &offset,
                       t->shape[0] * sizeof(float));
            put(index, "%s\"%s_scale\":\"%s\"", index->length ? "," : "",
                t->name, shard);
        } else {
            put_tensor(&json, t->name, "", h3_dtype_name(t->dtype), t->ndim,
                       t->shape, &offset, t->data_end - t->data_begin);
        }
        put(index, "%s\"%s\":\"%s\"", index->length ? "," : "", t->name,
            shard);
    }
    put(&json, "}");
    while (!json.failed && json.length % 8) put(&json, " ");
    if (json.failed || index->failed) {
        fail(error, error_size, "out of memory writing %s", path);
        goto done;
    }
    out = fopen(part, "wb");
    uint64_t header_size = json.length;
    unsigned char size_bytes[8];
    for (int b = 0; b < 8; b++)
        size_bytes[b] = (unsigned char)(header_size >> (8 * b));
    if (!out || fwrite(size_bytes, 1, 8, out) != 8 ||
        fwrite(json.text, 1, json.length, out) != json.length) {
        fail(error, error_size, "cannot write %s: %s", part, strerror(errno));
        goto done;
    }
    for (size_t i = 0; i < header->tensor_count; i++) {
        const h3_st_tensor *t = entries[i].tensor;
        if (entries[i].quantized) {
            uint64_t rows = t->shape[0], columns = t->shape[1];
            h3_gpu_tensor *bf16 = h3_weight_load_bf16(
                store, gpu, t->name, 2, t->shape, error, error_size);
            h3_gpu_tensor *q = h3_gpu_tensor_new_i8(gpu, rows * columns);
            h3_gpu_tensor *s = h3_gpu_tensor_new_f32(gpu, rows);
            int quantize_ok = bf16 && q && s && h3_gpu_begin(gpu) &&
                h3_gpu_quantize_weight_int8(gpu, q, s, bf16, (uint32_t)rows,
                                            (uint32_t)columns) &&
                h3_gpu_submit(gpu);
            int write_ok = quantize_ok &&
                fwrite(h3_gpu_tensor_contents(q), 1, rows * columns, out) ==
                    rows * columns &&
                fwrite(h3_gpu_tensor_contents(s), sizeof(float), rows, out) ==
                    rows;
            if (!quantize_ok && bf16)
                fail(error, error_size, "cannot quantize %s: %s", t->name,
                     h3_gpu_error(gpu));
            else if (quantize_ok && !write_ok)
                fail(error, error_size, "cannot write %s: %s", part,
                     strerror(errno));
            h3_gpu_tensor_free(bf16);
            h3_gpu_tensor_free(q);
            h3_gpu_tensor_free(s);
            if (!write_ok) goto done;
            (*quantized)++;
        } else {
            size_t bytes = (size_t)(t->data_end - t->data_begin);
            buffer = malloc(bytes ? bytes : 1);
            if (!buffer ||
                !h3_st_read_data(header, t, buffer, bytes, error,
                                 error_size)) {
                if (!buffer) fail(error, error_size, "out of memory");
                goto done;
            }
            if (fwrite(buffer, 1, bytes, out) != bytes) {
                fail(error, error_size, "cannot write %s: %s", part,
                     strerror(errno));
                goto done;
            }
            free(buffer);
            buffer = NULL;
        }
    }
    if (fclose(out)) {
        out = NULL;
        fail(error, error_size, "cannot write %s: %s", part, strerror(errno));
        goto done;
    }
    out = NULL;
    if (rename(part, path)) {
        fail(error, error_size, "cannot rename %s: %s", part, strerror(errno));
        goto done;
    }
    *total += offset;
    ok = 1;
done:
    if (out) fclose(out);
    if (!ok) remove(part);
    free(buffer);
    free(json.text);
    free(entries);
    return ok;
}

int h3_int8_save(const char *source, const char *output,
                 const char *shader_source_path,
                 char *error, size_t error_size) {
    const char *lora = getenv("H3_LORA");
    if (lora && *lora) {
        fail(error, error_size, "unset H3_LORA: the int8 files hold the base "
                                "weights (a LoRA merges as they load)");
        return 0;
    }
    if (!make_dirs(output)) {
        fail(error, error_size, "cannot create %s: %s", output,
             strerror(errno));
        return 0;
    }
    h3_weight_store *store = h3_weight_store_open(source, error, error_size);
    if (!store) return 0;
    h3_gpu *gpu = h3_gpu_create(shader_source_path, error, error_size);
    int ok = gpu != NULL;
    if (ok && !h3_gpu_has_int8_mlp(gpu)) {
        fail(error, error_size, "this GPU has no int8 path (M5 only)");
        ok = 0;
    }
    text index = {0};
    uint64_t total = 0;
    size_t quantized = 0, shards = h3_weight_store_shards(store);
    time_t started = time(NULL);
    for (size_t i = 0; ok && i < shards; i++) {
        const h3_st_header *header = h3_weight_store_header(store, i);
        fprintf(stderr, "\rsave int8 %4zu/%-4zu", i, shards);
        ok = write_shard(store, gpu, header, output, &index, &total,
                         &quantized, error, error_size);
    }
    if (ok) fprintf(stderr, "\rsave int8 %4zu/%-4zu\n", shards, shards);
    char from[1024], to[1024];
    snprintf(from, sizeof(from), "%s/model.safetensors.index.json", source);
    snprintf(to, sizeof(to), "%s/model.safetensors.index.json", output);
    struct stat info;
    if (ok && !stat(from, &info)) {
        FILE *out = fopen(to, "w");
        ok = out && !index.failed &&
             fprintf(out, "{\"metadata\":{\"total_size\":%llu},"
                          "\"weight_map\":{%s}}\n",
                     (unsigned long long)total,
                     index.text ? index.text : "") > 0;
        if (out && fclose(out)) ok = 0;
        if (!ok) fail(error, error_size, "cannot write %s", to);
    }
    snprintf(from, sizeof(from), "%s/config.json", source);
    snprintf(to, sizeof(to), "%s/config.json", output);
    if (ok && !stat(from, &info) && !copy_file(from, to)) {
        fail(error, error_size, "cannot copy %s", from);
        ok = 0;
    }
    if (ok)
        fprintf(stderr, "h3: int8: %zu linears quantized, %.1f GB in %zu "
                "shards, %lld s\n", quantized, (double)total / 1e9, shards,
                (long long)(time(NULL) - started));
    free(index.text);
    h3_gpu_free(gpu);
    h3_weight_store_free(store);
    return ok;
}
