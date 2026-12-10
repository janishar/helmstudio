/* helmstudio's patch, not upstream h3.c (VERSION, patches/h3-int8.diff):
 * write a DiT transformer folder with its core linears stored int8. */
#ifndef H3_INT8_H
#define H3_INT8_H

#include <stddef.h>

/* Read the BF16 transformer folder `source` and write `output` (made if
 * absent): each blocks.N.{attn.qkv_proj,attn.out_proj,mlp.fc1,mlp.fc2}.weight
 * becomes I8 [rows, cols] plus `<name>_scale` F32 [rows], quantized by the
 * same GPU kernel h3 runs at load (so bit for bit what it holds today);
 * every other tensor is copied unchanged, in the same shards, with the index
 * and config.json. Refused with H3_LORA set or without the M5 int8 path.
 * 0 with the error set on a failure. */
int h3_int8_save(const char *source, const char *output,
                 const char *shader_source_path,
                 char *error, size_t error_size);

#endif
