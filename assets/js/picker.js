/* 模型选择计算器：模型数据 + 估算规则 + 页面渲染。纯本地运行，不联网。
 *
 * 数据整理于 2026-12。文件大小是约数（GB），以模型页为准；新模型出来时改下面的 FAMILIES。
 * 估算规则见 estimate()，思路和第 01 章「按显存挑模型」一致：
 *   - N 卡 / A 卡：扩散模型 + 运行开销放得进显存 = 流畅；放不下但能部分卸载到内存 = 能跑但慢。
 *   - Mac：统一内存按 2/3（64GB 及以上按 3/4）估算可用量；文本编码器编码完会被部分释放，按一半计。
 *   - Mac 不支持 fp8 计算，fp8 版本不推荐给 Mac。
 */
(function () {
  "use strict";

  var HF = "https://huggingface.co/";

  /* ---------- 公共组件（文本编码器、VAE） ---------- */
  function f(name, size, folder, repo, path) {
    return { name: name, size: size, folder: folder, repo: repo, path: path || null };
  }
  var C = {
    clip_l: f("clip_l.safetensors", 0.25, "text_encoders", "comfyanonymous/flux_text_encoders", "clip_l.safetensors"),
    t5_fp16: f("t5xxl_fp16.safetensors", 9.79, "text_encoders", "comfyanonymous/flux_text_encoders", "t5xxl_fp16.safetensors"),
    t5_fp8: f("t5xxl_fp8_e4m3fn.safetensors", 4.89, "text_encoders", "comfyanonymous/flux_text_encoders", "t5xxl_fp8_e4m3fn.safetensors"),
    flux_vae: f("ae.safetensors", 0.34, "vae", "Comfy-Org/z_image_turbo", "split_files/vae/ae.safetensors"),
    umt5_fp8: f("umt5_xxl_fp8_e4m3fn_scaled.safetensors", 6.74, "text_encoders", "Comfy-Org/Wan_2.1_ComfyUI_repackaged", "split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors"),
    umt5_fp16: f("umt5_xxl_fp16.safetensors", 11.4, "text_encoders", "Comfy-Org/Wan_2.1_ComfyUI_repackaged", "split_files/text_encoders/umt5_xxl_fp16.safetensors"),
    wan21_vae: f("wan_2.1_vae.safetensors", 0.25, "vae", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/vae/wan_2.1_vae.safetensors"),
    wan22_vae: f("wan2.2_vae.safetensors", 1.41, "vae", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/vae/wan2.2_vae.safetensors"),
    qwen_te_fp8: f("qwen_2.5_vl_7b_fp8_scaled.safetensors", 9.38, "text_encoders", "Comfy-Org/Qwen-Image_ComfyUI", "split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors"),
    qwen_te_bf16: f("qwen_2.5_vl_7b.safetensors", 16.6, "text_encoders", "Comfy-Org/Qwen-Image_ComfyUI", "split_files/text_encoders/qwen_2.5_vl_7b.safetensors"),
    qwen_vae: f("qwen_image_vae.safetensors", 0.25, "vae", "Comfy-Org/Qwen-Image_ComfyUI", "split_files/vae/qwen_image_vae.safetensors"),
    qwen3_4b: f("qwen_3_4b.safetensors", 8.04, "text_encoders", "Comfy-Org/z_image_turbo", "split_files/text_encoders/qwen_3_4b.safetensors"),
    mistral_fp8: f("mistral_3_small_flux2_fp8.safetensors", 18.0, "text_encoders", "Comfy-Org/flux2-dev", "split_files/text_encoders/mistral_3_small_flux2_fp8.safetensors"),
    mistral_gguf: f("Mistral Small 3 的 GGUF 量化版（约 Q4，按模板说明选）", 14.0, "text_encoders", null, null),
    flux2_vae: f("flux2-vae.safetensors", 0.34, "vae", "Comfy-Org/flux2-dev", "split_files/vae/flux2-vae.safetensors")
  };

  /* 精度说明 */
  var PREC = {
    fp16: "原版精度，画质最好、体积最大",
    bf16: "原版精度，画质最好、体积最大",
    fp8: "画质接近原版，体积约减半；N 卡 40 系及更新最快",
    ckpt: "一体式文件，扩散模型、文本编码器、VAE 都在里面",
    Q8: "GGUF Q8，几乎无损",
    Q6: "GGUF Q6，接近原版",
    Q5: "GGUF Q5，轻微损失，性价比高",
    Q4: "GGUF Q4，有可见损失，仍然好用",
    Q3: "GGUF Q3，损失明显，放不下其他版本时再选"
  };

  /* ---------- 模型家族 ----------
   * tasks：t2i 文生图 / edit 图像编辑 / video 视频
   * act：运行时额外占用（激活值、VAE 解码等），GB
   * te：按平台选的文本编码器；vae：VAE 文件
   * variants：按画质从高到低排列；dit 为扩散模型大小；dual 表示两个模型轮流加载（下载两份）
   * noApple：Mac 不推荐（fp8）；exact：仓库路径是否确定，确定的才生成下载命令
   */
  var FAMILIES = [
    {
      id: "sd15", name: "Stable Diffusion 1.5", tasks: ["t2i"], act: 1, speed: 5,
      license: "CreativeML OpenRAIL-M，可商用（有使用限制）", commercial: true,
      note: "老模型，画质一般，但生态最大、要求最低。社区微调版在 Civitai 上很多。",
      guide: "02-nodes-core.html#node-checkpoint",
      variants: [
        { id: "sd15-fp16", label: "官方 fp16", prec: "ckpt", q: 1, dit: 1.7, calc: { te: 0.25, vae: 0.17 },
          files: [f("v1-5-pruned-emaonly-fp16.safetensors", 2.13, "checkpoints", "Comfy-Org/stable-diffusion-v1-5-archive", "v1-5-pruned-emaonly-fp16.safetensors")], exact: true }
      ]
    },
    {
      id: "sdxl", name: "SDXL 1.0", tasks: ["t2i"], act: 2, speed: 4,
      license: "OpenRAIL++，可商用（有使用限制）", commercial: true,
      note: "LoRA、ControlNet、IP-Adapter 生态最成熟。实际使用多选 Civitai 上的社区微调版，大小相同。",
      guide: "02-nodes-core.html#node-checkpoint",
      variants: [
        { id: "sdxl-fp16", label: "官方 base fp16", prec: "ckpt", q: 2, dit: 5.1, calc: { te: 1.6, vae: 0.17 },
          files: [f("sd_xl_base_1.0.safetensors", 6.94, "checkpoints", "stabilityai/stable-diffusion-xl-base-1.0", "sd_xl_base_1.0.safetensors")], exact: true }
      ]
    },
    {
      id: "zimage", name: "Z-Image Turbo", tasks: ["t2i"], act: 2.5, speed: 4, tags: ["中文提示词"],
      license: "Apache-2.0，可商用", commercial: true,
      note: "6B 蒸馏模型，约 8 步出图、cfg 1，写实效果好，中文提示词也能用。中低配置的首选之一。显存小可找 GGUF 量化版。",
      guide: "05-nodes-sampling.html#speed",
      te: { "default": [C.qwen3_4b] }, vae: [C.flux_vae],
      variants: [
        { id: "zimage-bf16", label: "bf16", prec: "bf16", q: 3.6, dit: 12.3,
          files: [f("z_image_turbo_bf16.safetensors", 12.3, "diffusion_models", "Comfy-Org/z_image_turbo", "split_files/diffusion_models/z_image_turbo_bf16.safetensors")], exact: true }
      ]
    },
    {
      id: "flux1", name: "FLUX.1 dev", tasks: ["t2i"], act: 2.5, speed: 2,
      license: "FLUX.1 [dev] 非商用许可；商用可换 FLUX.1 schnell（Apache-2.0，文件大小相同，4 步出图）", commercial: false,
      note: "画质、构图、英文理解都很好，LoRA 生态大。cfg 设 1，用 FluxGuidance 调强度。",
      guide: "05-nodes-sampling.html#node-fluxguidance",
      te: { apple: [C.t5_fp16, C.clip_l], "default": [C.t5_fp8, C.clip_l] }, vae: [C.flux_vae],
      variants: [
        { id: "flux1-fp16", label: "官方 fp16", prec: "fp16", q: 4.0, dit: 23.8,
          files: [f("flux1-dev.safetensors", 23.8, "diffusion_models", "black-forest-labs/FLUX.1-dev", "flux1-dev.safetensors")], exact: true,
          extra: "官方仓库需要先在网页上同意协议，再 hf auth login。" },
        { id: "flux1-q8", label: "GGUF Q8_0", prec: "Q8", q: 3.95, dit: 12.7, gguf: true,
          files: [f("flux1-dev-Q8_0.gguf", 12.7, "diffusion_models", "city96/FLUX.1-dev-gguf", "flux1-dev-Q8_0.gguf")], exact: true },
        { id: "flux1-fp8", label: "fp8 一体式", prec: "ckpt", q: 3.85, dit: 11.9, calc: { te: 5.1, vae: 0.34 }, noApple: true, single: true,
          files: [f("flux1-dev-fp8.safetensors", 17.2, "checkpoints", "Comfy-Org/flux1-dev", "flux1-dev-fp8.safetensors")], exact: true,
          extra: "一体式文件，用 Load Checkpoint 加载，不用再下文本编码器和 VAE。" },
        { id: "flux1-q6", label: "GGUF Q6_K", prec: "Q6", q: 3.8, dit: 9.86, gguf: true,
          files: [f("flux1-dev-Q6_K.gguf", 9.86, "diffusion_models", "city96/FLUX.1-dev-gguf", "flux1-dev-Q6_K.gguf")], exact: true },
        { id: "flux1-q5", label: "GGUF Q5_K_S", prec: "Q5", q: 3.6, dit: 8.29, gguf: true,
          files: [f("flux1-dev-Q5_K_S.gguf", 8.29, "diffusion_models", "city96/FLUX.1-dev-gguf", "flux1-dev-Q5_K_S.gguf")], exact: true },
        { id: "flux1-q4", label: "GGUF Q4_K_S", prec: "Q4", q: 3.4, dit: 6.81, gguf: true,
          files: [f("flux1-dev-Q4_K_S.gguf", 6.81, "diffusion_models", "city96/FLUX.1-dev-gguf", "flux1-dev-Q4_K_S.gguf")], exact: true },
        { id: "flux1-q3", label: "GGUF Q3_K_S", prec: "Q3", q: 2.8, dit: 5.23, gguf: true,
          files: [f("flux1-dev-Q3_K_S.gguf", 5.23, "diffusion_models", "city96/FLUX.1-dev-gguf", "flux1-dev-Q3_K_S.gguf")], exact: true }
      ]
    },
    {
      id: "qwenimage", name: "Qwen-Image", tasks: ["t2i"], act: 3, speed: 2, tags: ["中文文字", "中文提示词"],
      license: "Apache-2.0，可商用", commercial: true,
      note: "20B 大模型，能在图里写准确的中文，海报、设计图首选。配 Lightning LoRA 可降到 4–8 步。",
      guide: "05-nodes-sampling.html#node-qwen",
      te: { apple: [C.qwen_te_bf16], "default": [C.qwen_te_fp8] }, vae: [C.qwen_vae],
      variants: [
        { id: "qwen-bf16", label: "bf16", prec: "bf16", q: 4.5, dit: 40.9,
          files: [f("qwen_image_bf16.safetensors", 40.9, "diffusion_models", "Comfy-Org/Qwen-Image_ComfyUI", "split_files/diffusion_models/qwen_image_bf16.safetensors")], exact: true },
        { id: "qwen-fp8", label: "fp8", prec: "fp8", q: 4.4, dit: 20.4, noApple: true,
          files: [f("qwen_image_fp8_e4m3fn.safetensors", 20.4, "diffusion_models", "Comfy-Org/Qwen-Image_ComfyUI", "split_files/diffusion_models/qwen_image_fp8_e4m3fn.safetensors")], exact: true },
        { id: "qwen-q8", label: "GGUF Q8_0", prec: "Q8", q: 4.4, dit: 21.8, gguf: true, files: [f("文件名含 Q8_0 的 .gguf", 21.8, "diffusion_models", "city96/Qwen-Image-gguf")] },
        { id: "qwen-q6", label: "GGUF Q6_K", prec: "Q6", q: 4.3, dit: 16.8, gguf: true, files: [f("文件名含 Q6_K 的 .gguf", 16.8, "diffusion_models", "city96/Qwen-Image-gguf")] },
        { id: "qwen-q5", label: "GGUF Q5_K_M", prec: "Q5", q: 4.15, dit: 14.9, gguf: true, files: [f("文件名含 Q5_K_M 的 .gguf", 14.9, "diffusion_models", "city96/Qwen-Image-gguf")] },
        { id: "qwen-q4", label: "GGUF Q4_K_M", prec: "Q4", q: 3.95, dit: 13.1, gguf: true, files: [f("文件名含 Q4_K_M 的 .gguf", 13.1, "diffusion_models", "city96/Qwen-Image-gguf")] },
        { id: "qwen-q3", label: "GGUF Q3_K_M", prec: "Q3", q: 3.4, dit: 9.7, gguf: true, files: [f("文件名含 Q3_K_M 的 .gguf", 9.7, "diffusion_models", "city96/Qwen-Image-gguf")] }
      ]
    },
    {
      id: "flux2", name: "FLUX.2 dev", tasks: ["t2i", "edit"], act: 6, speed: 1, fresh: true,
      license: "FLUX.2 [dev] 非商用许可", commercial: false,
      note: "32B 新一代模型，画质和多图参考编辑都很强，但非常大，文本编码器本身就是 24B 的 Mistral。参数以官方模板为准。",
      guide: "05-nodes-sampling.html#others",
      te: { apple: [C.mistral_gguf], "default": [C.mistral_fp8] }, vae: [C.flux2_vae],
      variants: [
        { id: "flux2-fp8", label: "fp8mixed", prec: "fp8", q: 4.9, dit: 35.5, noApple: true,
          files: [f("flux2_dev_fp8mixed.safetensors", 35.5, "diffusion_models", "Comfy-Org/flux2-dev", "split_files/diffusion_models/flux2_dev_fp8mixed.safetensors")], exact: true },
        { id: "flux2-q5", label: "GGUF Q5 左右", prec: "Q5", q: 4.6, dit: 23, gguf: true, files: [f("FLUX.2 dev 的 GGUF Q5 量化版（在 Hugging Face 搜索 FLUX.2-dev GGUF）", 23, "diffusion_models", null)] },
        { id: "flux2-q4", label: "GGUF Q4 左右", prec: "Q4", q: 4.4, dit: 19, gguf: true, files: [f("FLUX.2 dev 的 GGUF Q4 量化版（在 Hugging Face 搜索 FLUX.2-dev GGUF）", 19, "diffusion_models", null)] }
      ]
    },
    {
      id: "kontext", name: "FLUX.1 Kontext dev", tasks: ["edit"], act: 3, speed: 2,
      license: "FLUX.1 [dev] 非商用许可", commercial: false,
      note: "一句话改图：换背景、换衣服、改风格，人物一致性好。FluxGuidance 约 2.5。",
      guide: "05-nodes-sampling.html#node-kontext",
      te: { apple: [C.t5_fp16, C.clip_l], "default": [C.t5_fp8, C.clip_l] }, vae: [C.flux_vae],
      variants: [
        { id: "kontext-fp8", label: "fp8", prec: "fp8", q: 4.0, dit: 11.9, noApple: true,
          files: [f("flux1-dev-kontext_fp8_scaled.safetensors", 11.9, "diffusion_models", "Comfy-Org/flux1-kontext-dev_ComfyUI", "split_files/diffusion_models/flux1-dev-kontext_fp8_scaled.safetensors")], exact: true },
        { id: "kontext-q8", label: "GGUF Q8_0", prec: "Q8", q: 4.0, dit: 12.7, gguf: true, files: [f("文件名含 Q8_0 的 .gguf", 12.7, "diffusion_models", "QuantStack/FLUX.1-Kontext-dev-GGUF")] },
        { id: "kontext-q6", label: "GGUF Q6_K", prec: "Q6", q: 3.85, dit: 9.9, gguf: true, files: [f("文件名含 Q6_K 的 .gguf", 9.9, "diffusion_models", "QuantStack/FLUX.1-Kontext-dev-GGUF")] },
        { id: "kontext-q4", label: "GGUF Q4_K_M", prec: "Q4", q: 3.5, dit: 6.9, gguf: true, files: [f("文件名含 Q4_K_M 的 .gguf", 6.9, "diffusion_models", "QuantStack/FLUX.1-Kontext-dev-GGUF")] }
      ]
    },
    {
      id: "qwenedit", name: "Qwen-Image-Edit 2509", tasks: ["edit"], act: 3.5, speed: 2, tags: ["中文文字", "中文提示词"],
      license: "Apache-2.0，可商用", commercial: true,
      note: "中文指令改图，支持最多 3 张参考图，能改图里的中文文字。配 Lightning LoRA 可降到 4–8 步。",
      guide: "05-nodes-sampling.html#node-qwen",
      te: { apple: [C.qwen_te_bf16], "default": [C.qwen_te_fp8] }, vae: [C.qwen_vae],
      variants: [
        { id: "qedit-bf16", label: "bf16", prec: "bf16", q: 4.5, dit: 40.9,
          files: [f("qwen_image_edit_2509_bf16.safetensors", 40.9, "diffusion_models", "Comfy-Org/Qwen-Image-Edit_ComfyUI", "split_files/diffusion_models/qwen_image_edit_2509_bf16.safetensors")], exact: true },
        { id: "qedit-fp8", label: "fp8", prec: "fp8", q: 4.4, dit: 20.4, noApple: true,
          files: [f("qwen_image_edit_2509_fp8_e4m3fn.safetensors", 20.4, "diffusion_models", "Comfy-Org/Qwen-Image-Edit_ComfyUI", "split_files/diffusion_models/qwen_image_edit_2509_fp8_e4m3fn.safetensors")], exact: true },
        { id: "qedit-q8", label: "GGUF Q8_0", prec: "Q8", q: 4.4, dit: 21.8, gguf: true, files: [f("文件名含 Q8_0 的 .gguf", 21.8, "diffusion_models", "QuantStack/Qwen-Image-Edit-2509-GGUF")] },
        { id: "qedit-q6", label: "GGUF Q6_K", prec: "Q6", q: 4.3, dit: 16.8, gguf: true, files: [f("文件名含 Q6_K 的 .gguf", 16.8, "diffusion_models", "QuantStack/Qwen-Image-Edit-2509-GGUF")] },
        { id: "qedit-q5", label: "GGUF Q5_K_M", prec: "Q5", q: 4.15, dit: 14.9, gguf: true, files: [f("文件名含 Q5_K_M 的 .gguf", 14.9, "diffusion_models", "QuantStack/Qwen-Image-Edit-2509-GGUF")] },
        { id: "qedit-q4", label: "GGUF Q4_K_M", prec: "Q4", q: 3.95, dit: 13.1, gguf: true, files: [f("文件名含 Q4_K_M 的 .gguf", 13.1, "diffusion_models", "QuantStack/Qwen-Image-Edit-2509-GGUF")] }
      ]
    },
    {
      id: "wan21s", name: "Wan 2.1 T2V 1.3B", tasks: ["video"], act: 3, speed: 4,
      license: "Apache-2.0，可商用", commercial: true,
      note: "最小的 Wan，只能文生视频，画质一般，适合低显存入门。480p、81 帧。",
      guide: "06-nodes-video.html#wan",
      te: { apple: [C.umt5_fp16], "default": [C.umt5_fp8] }, vae: [C.wan21_vae],
      variants: [
        { id: "wan21s-fp16", label: "fp16", prec: "fp16", q: 2.0, dit: 2.84,
          files: [f("wan2.1_t2v_1.3B_fp16.safetensors", 2.84, "diffusion_models", "Comfy-Org/Wan_2.1_ComfyUI_repackaged", "split_files/diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors")], exact: true }
      ]
    },
    {
      id: "wan22s", name: "Wan 2.2 TI2V 5B", tasks: ["video"], act: 5, speed: 3,
      license: "Apache-2.0，可商用", commercial: true,
      note: "文生视频和图生视频合一，24 fps，显存要求低。用 Wan 2.2 专用 VAE。",
      guide: "06-nodes-video.html#wan",
      te: { apple: [C.umt5_fp16], "default": [C.umt5_fp8] }, vae: [C.wan22_vae],
      variants: [
        { id: "wan22s-fp16", label: "fp16", prec: "fp16", q: 3.0, dit: 9.99,
          files: [f("wan2.2_ti2v_5B_fp16.safetensors", 9.99, "diffusion_models", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors")], exact: true }
      ]
    },
    {
      id: "wan22", name: "Wan 2.2 A14B", tasks: ["video"], act: 6, speed: 1,
      license: "Apache-2.0，可商用", commercial: true,
      note: "目前开源视频的主力，高噪声 + 低噪声两个模型分段采样（轮流加载，显存按一个算，下载要两份）。下面以文生视频（T2V）为例，图生视频把文件名里的 t2v 换成 i2v。配 4 步加速 LoRA 能快很多。",
      guide: "06-nodes-video.html#wan22",
      te: { apple: [C.umt5_fp16], "default": [C.umt5_fp8] }, vae: [C.wan21_vae],
      variants: [
        { id: "wan22-fp16", label: "fp16", prec: "fp16", q: 4.5, dit: 28.6, dual: true,
          files: [f("wan2.2_t2v_high_noise_14B_fp16.safetensors", 28.6, "diffusion_models", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/diffusion_models/wan2.2_t2v_high_noise_14B_fp16.safetensors"),
                  f("wan2.2_t2v_low_noise_14B_fp16.safetensors", 28.6, "diffusion_models", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/diffusion_models/wan2.2_t2v_low_noise_14B_fp16.safetensors")], exact: true },
        { id: "wan22-fp8", label: "fp8_scaled", prec: "fp8", q: 4.4, dit: 14.3, dual: true, noApple: true,
          files: [f("wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors", 14.3, "diffusion_models", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/diffusion_models/wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors"),
                  f("wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors", 14.3, "diffusion_models", "Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "split_files/diffusion_models/wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors")], exact: true },
        { id: "wan22-q8", label: "GGUF Q8_0", prec: "Q8", q: 4.4, dit: 15.4, dual: true, gguf: true,
          files: [f("HighNoise 和 LowNoise 目录下各一个 Q8_0 .gguf", 30.8, "diffusion_models", "QuantStack/Wan2.2-T2V-A14B-GGUF")] },
        { id: "wan22-q6", label: "GGUF Q6_K", prec: "Q6", q: 4.3, dit: 12.0, dual: true, gguf: true,
          files: [f("HighNoise 和 LowNoise 目录下各一个 Q6_K .gguf", 24, "diffusion_models", "QuantStack/Wan2.2-T2V-A14B-GGUF")] },
        { id: "wan22-q5", label: "GGUF Q5_K_M", prec: "Q5", q: 4.15, dit: 10.8, dual: true, gguf: true,
          files: [f("HighNoise 和 LowNoise 目录下各一个 Q5_K_M .gguf", 21.6, "diffusion_models", "QuantStack/Wan2.2-T2V-A14B-GGUF")] },
        { id: "wan22-q4", label: "GGUF Q4_K_M", prec: "Q4", q: 3.95, dit: 9.65, dual: true, gguf: true,
          files: [f("HighNoise 和 LowNoise 目录下各一个 Q4_K_M .gguf", 19.3, "diffusion_models", "QuantStack/Wan2.2-T2V-A14B-GGUF")] },
        { id: "wan22-q3", label: "GGUF Q3_K_M", prec: "Q3", q: 3.4, dit: 7.2, dual: true, gguf: true,
          files: [f("HighNoise 和 LowNoise 目录下各一个 Q3_K_M .gguf", 14.4, "diffusion_models", "QuantStack/Wan2.2-T2V-A14B-GGUF")] }
      ]
    }
  ];

  var TASKS = { t2i: "文生图", edit: "图像编辑（一句话改图）", video: "视频生成" };

  /* ---------- 硬件预设 ---------- */
  var NV = [
    ["RTX 5090", 32, "blackwell"], ["RTX 5080", 16, "blackwell"], ["RTX 5070 Ti", 16, "blackwell"], ["RTX 5070", 12, "blackwell"],
    ["RTX 5060 Ti 16GB", 16, "blackwell"], ["RTX 5060 Ti 8GB", 8, "blackwell"], ["RTX 5060", 8, "blackwell"],
    ["RTX 4090", 24, "ada"], ["RTX 4080 / 4080 Super", 16, "ada"], ["RTX 4070 Ti Super", 16, "ada"], ["RTX 4070 Ti", 12, "ada"],
    ["RTX 4070 / 4070 Super", 12, "ada"], ["RTX 4060 Ti 16GB", 16, "ada"], ["RTX 4060 Ti 8GB", 8, "ada"], ["RTX 4060", 8, "ada"],
    ["RTX 3090 / 3090 Ti", 24, "ampere"], ["RTX 3080 12GB", 12, "ampere"], ["RTX 3080 10GB", 10, "ampere"], ["RTX 3070 / 3070 Ti", 8, "ampere"],
    ["RTX 3060 Ti", 8, "ampere"], ["RTX 3060 12GB", 12, "ampere"], ["RTX 2080 Ti", 11, "turing"], ["RTX 2060", 6, "turing"], ["GTX 1660 系列", 6, "turing"],
    ["笔记本 RTX 5090", 24, "blackwell"], ["笔记本 RTX 4090", 16, "ada"], ["笔记本 RTX 4080", 12, "ada"], ["笔记本 RTX 4070", 8, "ada"], ["笔记本 RTX 4060", 8, "ada"],
    ["RTX 6000 Ada / A6000", 48, "ada"], ["RTX PRO 6000 Blackwell", 96, "blackwell"]
  ];
  var AMD = [["RX 9070 XT", 16], ["RX 9060 XT 16GB", 16], ["RX 7900 XTX", 24], ["RX 7900 XT", 20], ["RX 7800 XT", 16], ["RX 7700 XT", 12], ["RX 7600", 8]];
  var CHIPS = ["M1", "M1 Pro", "M1 Max", "M1 Ultra", "M2", "M2 Pro", "M2 Max", "M2 Ultra", "M3", "M3 Pro", "M3 Max", "M3 Ultra",
    "M4", "M4 Pro", "M4 Max", "M5", "M5 Pro", "M5 Max"];
  var MAC_MEM = [8, 16, 18, 24, 32, 36, 48, 64, 96, 128, 192, 256, 512];

  /* ---------- 估算 ---------- */
  function sum(list) { return list.reduce(function (a, x) { return a + x.size; }, 0); }

  function platformKey(dev) { return dev.type === "apple" ? "apple" : "default"; }

  function parts(fam, v, dev) {
    if (v.calc) return { te: v.calc.te, vae: v.calc.vae, teFiles: [], vaeFiles: [] };
    var teFiles = fam.te ? (fam.te[platformKey(dev)] || fam.te["default"]) : [];
    var vaeFiles = fam.vae || [];
    return { te: sum(teFiles), vae: sum(vaeFiles), teFiles: teFiles, vaeFiles: vaeFiles };
  }

  function budget(dev) {
    if (dev.type === "apple") {
      var r = dev.mem >= 64 ? 0.75 : 0.67;
      return { gpu: dev.mem * r, ratio: r };
    }
    if (dev.type === "cpu") return { gpu: 0 };
    return { gpu: dev.vram };
  }

  /* 返回 { level: good | slow | tight | no | skip, need, cap, reason } */
  function estimate(fam, v, dev) {
    var p = parts(fam, v, dev);
    var b = budget(dev);
    if (dev.type === "apple" && v.noApple) return { level: "skip", reason: "Mac 不支持 fp8 计算，选 GGUF 或 fp16 / bf16 版本" };
    if (dev.type === "cpu") {
      if (fam.id === "sd15") return { level: "slow", need: v.dit + p.te + p.vae, cap: dev.ram, reason: "纯 CPU 能跑但很慢，一张图可能要几分钟" };
      return { level: "no", need: v.dit + p.te, cap: dev.ram, reason: "没有可用的显卡，建议用云端 GPU 或 API 节点" };
    }
    if (dev.type === "apple") {
      var needA = v.dit + p.te * 0.5 + p.vae + fam.act;
      if (needA <= b.gpu) return { level: "good", need: needA, cap: b.gpu };
      if (needA <= dev.mem * 0.85) return { level: "tight", need: needA, cap: b.gpu, reason: "超出默认可用量，需要关闭其他程序；可以调高 GPU 内存上限（见下方说明）" };
      return { level: "no", need: needA, cap: b.gpu, reason: "统一内存不够" };
    }
    // N 卡 / A 卡
    var need = v.dit + fam.act;
    var files = v.dit + p.te + p.vae;
    var ramOk = files <= dev.ram + dev.vram - 6;
    if (need <= dev.vram * 0.92 && ramOk) return { level: "good", need: need, cap: dev.vram };
    if (v.dit * 0.4 + fam.act <= dev.vram && ramOk) {
      return { level: "slow", need: need, cap: dev.vram, reason: "显存放不下整个模型，ComfyUI 会把一部分卸载到内存，速度明显变慢" };
    }
    if (!ramOk) return { level: "no", need: need, cap: dev.vram, reason: "显存加内存都放不下，需要更大的内存（建议 " + Math.ceil(files + 8) + "GB 以上）" };
    return { level: "no", need: need, cap: dev.vram, reason: "显存不够" };
  }

  var LEVEL = {
    good: { text: "流畅", cls: "ok", rank: 3 },
    slow: { text: "能跑，较慢", cls: "warn", rank: 2 },
    tight: { text: "勉强", cls: "warn", rank: 1 },
    no: { text: "跑不动", cls: "danger", rank: 0 },
    skip: { text: "不适用", cls: "", rank: -1 }
  };

  function recommend(fam, dev) {
    var rows = fam.variants.map(function (v) { return { v: v, e: estimate(fam, v, dev) }; });
    var best = null, fallback = null;
    // 都放不下时，在画质和超出程度之间取舍：超出越多扣分越多（卸载越多越慢）
    function fallbackScore(r) { return r.v.q - 1.5 * Math.max(0, r.e.need / r.e.cap - 1); }
    rows.forEach(function (r) {
      if (r.e.level === "good" && (!best || r.v.q > best.v.q)) best = r;
      if ((r.e.level === "slow" || r.e.level === "tight") && (!fallback || fallbackScore(r) > fallbackScore(fallback))) fallback = r;
    });
    var pick = best || fallback;
    // 「更好画质」只提示往上一档：画质更高的版本里，所需内存最少的那个
    var upgrade = null;
    if (pick) {
      rows.forEach(function (r) {
        if (r.v.q > pick.v.q + 0.05 && (r.e.level === "slow" || r.e.level === "tight") && (!upgrade || r.e.need < upgrade.e.need)) upgrade = r;
      });
    }
    return { rows: rows, pick: pick, upgrade: upgrade };
  }

  function score(fam, rec, prefs, dev) {
    if (!rec.pick) return -99;
    var s = rec.pick.v.q + LEVEL[rec.pick.e.level].rank * 0.6;
    if (prefs.pref === "speed") s += fam.speed * 0.5;
    else if (prefs.pref === "quality") s += rec.pick.v.q * 0.5;
    else s += fam.speed * 0.2;
    if (prefs.commercial && !fam.commercial) s -= 3;
    if (dev.type === "apple" && fam.tasks.indexOf("video") >= 0) s -= fam.speed < 3 ? 1 : 0;
    return s;
  }

  /* ---------- 渲染工具 ---------- */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function gb(x) { return (Math.round(x * 10) / 10).toFixed(1) + " GB"; }

  function filesFor(fam, v, dev) {
    var p = parts(fam, v, dev);
    var out = v.files.map(function (x) { return x; });
    if (!v.calc) out = out.concat(p.teFiles, p.vaeFiles);
    return out;
  }

  function speedText(fam, e, dev) {
    var s = fam.speed;
    if (dev.type === "apple") s -= 1;
    if (e.level === "slow" || e.level === "tight") s -= 1;
    if (dev.type === "nvidia" && (dev.gen === "ada" || dev.gen === "blackwell")) s += 0.5;
    if (s >= 4) return "快";
    if (s >= 3) return "中等";
    if (s >= 2) return "偏慢";
    return "很慢";
  }

  function memBar(e) {
    if (!e.cap) return "";
    var pct = Math.min(100, Math.round((e.need / e.cap) * 100));
    var cls = e.level === "good" ? "ok" : e.level === "no" ? "danger" : "warn";
    return '<div class="membar"><div class="membar-track"><div class="membar-fill ' + cls + '" style="width:' + pct + '%"></div></div>' +
      '<span>约需 ' + gb(e.need) + ' / 可用 ' + gb(e.cap) + "</span></div>";
  }

  function fileTable(list) {
    var rows = list.map(function (x) {
      var where = x.repo
        ? '<a href="' + HF + x.repo + (x.path ? "/blob/main/" + x.path : "/tree/main") + '" target="_blank" rel="noopener">' + esc(x.repo) + "</a>"
        : '<a href="' + HF + 'models?search=FLUX.2-dev%20gguf" target="_blank" rel="noopener">搜索 Hugging Face</a>';
      return "<tr><td><code>" + esc(x.name) + "</code></td><td>" + gb(x.size) + "</td><td><code>models/" + esc(x.folder) + "/</code></td><td>" + where + "</td></tr>";
    }).join("");
    return '<div class="table-wrap"><table><tr><th>文件</th><th>大小</th><th>放到</th><th>来源</th></tr>' + rows + "</table></div>";
  }

  function commands(list) {
    var seen = {}, lines = [], manual = [];
    list.forEach(function (x) {
      var key = x.repo + "|" + (x.path || x.name);
      if (seen[key]) return;
      seen[key] = 1;
      if (x.repo && x.path) {
        lines.push("hf download " + x.repo + " " + x.path + " --local-dir ./hf-download");
        lines.push("mv ./hf-download/" + x.path + " ComfyUI/models/" + x.folder + "/");
      } else {
        manual.push("# 手动下载：" + x.name + (x.repo ? "（" + HF + x.repo + "）" : "") + " → ComfyUI/models/" + x.folder + "/");
      }
    });
    return lines.concat(manual).join("\n");
  }

  function devLabel(dev) {
    if (dev.type === "apple") return "Apple " + dev.chip + " · " + dev.mem + "GB 统一内存";
    if (dev.type === "cpu") return "无独立显卡 · 内存 " + dev.ram + "GB";
    return (dev.gpuName || (dev.type === "amd" ? "AMD 显卡" : "NVIDIA 显卡")) + " · 显存 " + dev.vram + "GB · 内存 " + dev.ram + "GB";
  }

  /* 推荐卡片 */
  function card(fam, rec, dev, prefs, rank) {
    var pick = rec.pick, v = pick.v, e = pick.e;
    var lv = LEVEL[e.level];
    var files = filesFor(fam, v, dev);
    var total = files.reduce(function (a, x) { return a + x.size; }, 0);
    var tags = (fam.tags || []).map(function (t) { return '<span class="pill">' + esc(t) + "</span>"; }).join(" ");
    var html = '<div class="rec">';
    html += '<div class="rec-head"><span class="rec-rank">' + rank + '</span><div class="rec-title"><h4>' + esc(fam.name) + " · " + esc(v.label) + "</h4>" +
      '<div class="rec-tags"><span class="pill ' + lv.cls + '">' + lv.text + '</span> <span class="pill">速度：' + speedText(fam, e, dev) + "</span> " +
      (fam.commercial ? '<span class="pill ok">可商用</span>' : '<span class="pill warn">非商用</span>') + " " + tags + (fam.fresh ? ' <span class="pill">新模型</span>' : "") + "</div></div></div>";
    html += memBar(e);
    html += "<p>" + esc(fam.note) + "</p>";
    html += '<p class="rec-meta"><strong>精度</strong>：' + esc(PREC[v.prec] || v.prec) + "。" +
      (v.gguf ? "需要安装 <strong>ComfyUI-GGUF</strong>，用 Unet Loader (GGUF) 加载。" : "") +
      (v.dual ? "高噪声、低噪声两个模型轮流加载。" : "") +
      (e.reason ? " " + esc(e.reason) + "。" : "") + (v.extra ? " " + esc(v.extra) : "") + "</p>";
    html += '<p class="rec-meta"><strong>许可</strong>：' + esc(fam.license) + "。<strong>下载合计</strong>约 " + gb(total) + "。</p>";
    if (prefs.commercial && !fam.commercial) html += '<div class="callout warn"><p>你勾选了「需要商用」，这个模型的许可证不允许商用，只能用于学习和测试。</p></div>';
    if (rec.upgrade) {
      html += '<p class="rec-meta">想要更好画质：<strong>' + esc(rec.upgrade.v.label) + "</strong>（约需 " + gb(rec.upgrade.e.need) + "，" + LEVEL[rec.upgrade.e.level].text + "）。</p>";
    }
    html += fileTable(files);
    html += "<details><summary>下载命令</summary><pre><code>" + esc(commands(files)) + "</code></pre>" +
      '<p class="rec-meta">先 <code>pip install -U huggingface_hub</code>；国内网络见 <a href="01-models.html#sources">第 01 章 · 去哪里下载</a>。<code>ComfyUI/</code> 换成你的安装目录。</p></details>';
    html += "<details><summary>所有版本对比</summary>" + variantTable(fam, rec, dev) + "</details>";
    html += '<div class="rec-actions"><a href="' + fam.guide + '">怎么用：相关章节</a>' +
      '<button type="button" class="btn-ghost" data-ask="' + esc(fam.id) + '">问 Agent：为什么推荐这个</button></div>';
    html += "</div>";
    return html;
  }

  function variantTable(fam, rec, dev) {
    var rows = rec.rows.map(function (r) {
      var lv = LEVEL[r.e.level];
      return "<tr><td>" + esc(r.v.label) + "</td><td>" + gb(r.v.dit) + (r.v.dual ? " ×2" : "") + "</td><td>" +
        (r.e.need ? gb(r.e.need) : "—") + '</td><td><span class="pill ' + lv.cls + '">' + lv.text + "</span>" +
        (r.e.level === "skip" ? " " + esc(r.e.reason) : "") + "</td></tr>";
    }).join("");
    return '<div class="table-wrap"><table><tr><th>版本</th><th>扩散模型</th><th>运行约需</th><th>你的设备</th></tr>' + rows + "</table></div>";
  }

  /* 给 Agent 和调试用 */
  window.ModelPicker = { FAMILIES: FAMILIES, estimate: estimate, recommend: recommend, budget: budget };

  /* ---------- 页面 ---------- */
  var form = document.getElementById("picker-form");
  var out = document.getElementById("picker-results");
  if (!form || !out) return;

  var STORE = "cl-picker";
  function load() { try { return JSON.parse(localStorage.getItem(STORE)) || null; } catch (e) { return null; } }
  function save(v) { try { localStorage.setItem(STORE, JSON.stringify(v)); } catch (e) {} }

  function fillSelect(sel, items, fmt) {
    sel.innerHTML = items.map(function (it, i) { return '<option value="' + i + '">' + esc(fmt(it)) + "</option>"; }).join("") +
      '<option value="custom">其他 / 自定义</option>';
  }
  var $ = function (id) { return document.getElementById(id); };
  fillSelect($("nv-gpu"), NV, function (x) { return x[0] + "（" + x[1] + "GB）"; });
  fillSelect($("amd-gpu"), AMD, function (x) { return x[0] + "（" + x[1] + "GB）"; });
  $("mac-chip").innerHTML = CHIPS.map(function (c) { return "<option>" + c + "</option>"; }).join("");
  $("mac-mem").innerHTML = MAC_MEM.map(function (m) { return '<option value="' + m + '">' + m + "GB</option>"; }).join("");

  // 自定义模型的「家族」下拉
  $("custom-kind").innerHTML = '<option value="image">图像模型</option><option value="video">视频模型</option>';

  function readForm() {
    var type = (form.querySelector("input[name=dtype]:checked") || {}).value || "nvidia";
    var dev = { type: type, ram: +$("ram").value || 32 };
    if (type === "nvidia") {
      var i = $("nv-gpu").value;
      dev.vram = +$("vram").value || 8;
      dev.gen = i === "custom" ? $("nv-gen").value : NV[+i][2];
      dev.gpuName = i === "custom" ? "NVIDIA 显卡" : NV[+i][0];
    } else if (type === "amd") {
      var j = $("amd-gpu").value;
      dev.vram = +$("vram").value || 8;
      dev.gpuName = j === "custom" ? "AMD 显卡" : AMD[+j][0];
    } else if (type === "apple") {
      dev.chip = $("mac-chip").value;
      dev.mem = +$("mac-mem").value;
    }
    var tasks = Array.prototype.slice.call(form.querySelectorAll("input[name=task]:checked")).map(function (x) { return x.value; });
    var prefs = {
      pref: (form.querySelector("input[name=pref]:checked") || {}).value || "balance",
      commercial: $("commercial").checked,
      chinese: $("chinese").checked
    };
    return { dev: dev, tasks: tasks, prefs: prefs };
  }

  function syncFields() {
    var type = (form.querySelector("input[name=dtype]:checked") || {}).value;
    Array.prototype.forEach.call(form.querySelectorAll("[data-for]"), function (el) {
      el.hidden = el.getAttribute("data-for").split(" ").indexOf(type) < 0;
    });
    $("nv-gen-wrap").hidden = !(type === "nvidia" && $("nv-gpu").value === "custom");
  }

  function presetVram() {
    var type = (form.querySelector("input[name=dtype]:checked") || {}).value;
    if (type === "nvidia" && $("nv-gpu").value !== "custom") $("vram").value = NV[+$("nv-gpu").value][1];
    if (type === "amd" && $("amd-gpu").value !== "custom") $("vram").value = AMD[+$("amd-gpu").value][1];
  }

  var lastState = null;

  function render() {
    syncFields();
    var st = readForm();
    lastState = st;
    save({
      dtype: st.dev.type, nv: $("nv-gpu").value, amd: $("amd-gpu").value, gen: $("nv-gen").value, vram: $("vram").value, ram: $("ram").value,
      chip: $("mac-chip").value, mem: $("mac-mem").value, tasks: st.tasks, pref: st.prefs.pref, commercial: st.prefs.commercial, chinese: st.prefs.chinese
    });
    var dev = st.dev, b = budget(dev);
    var html = '<div class="picker-summary"><div><small>你的设备</small><strong>' + esc(devLabel(dev)) + "</strong></div>";
    if (dev.type === "apple") {
      html += "<div><small>可用于模型（估算）</small><strong>约 " + gb(b.gpu) + "</strong><span>按统一内存的 " + Math.round(b.ratio * 100) + "% 估算</span></div>";
    } else if (dev.type !== "cpu") {
      html += "<div><small>显存 / 内存</small><strong>" + dev.vram + "GB / " + dev.ram + "GB</strong><span>放不下的部分会卸载到内存</span></div>";
    }
    html += "</div>";

    if (dev.type === "apple") {
      html += '<div class="callout tip"><div class="callout-title">Mac 用户注意</div><p>Mac 不支持 fp8 计算，推荐结果里只有 GGUF 和 fp16 / bf16 版本；GGUF 需要安装 ComfyUI-GGUF。速度比同档 N 卡慢很多，视频尤其明显。macOS 默认只允许 GPU 使用约 2/3–3/4 的统一内存，可以用 <code>sudo sysctl iogpu.wired_limit_mb=&lt;MB&gt;</code> 临时调高（重启后恢复，调太高会让系统卡顿）。</p></div>';
    }
    if (dev.type === "amd") {
      html += '<div class="callout tip"><div class="callout-title">A 卡用户注意</div><p>A 卡要用 ROCm（Linux 最稳，Windows 支持视版本而定）。下面按显存估算，实际速度和兼容性比同档 N 卡差，遇到 fp8 报错就换 GGUF 版本。</p></div>';
    }
    if (dev.type === "cpu") {
      html += '<div class="callout warn"><div class="callout-title">没有独立显卡</div><p>纯 CPU 只适合体验 SD1.5，其他模型都不现实。建议租用云端 GPU，或者用第 06 章讲的 API 节点。</p></div>';
    }
    if (!st.tasks.length) html += "<p>至少勾选一种用途。</p>";

    st.tasks.forEach(function (task) {
      var fams = FAMILIES.filter(function (fm) { return fm.tasks.indexOf(task) >= 0; });
      var recs = fams.map(function (fm) {
        var rec = recommend(fm, dev);
        var s = score(fm, rec, st.prefs, dev);
        if (st.prefs.chinese && (fm.tags || []).indexOf("中文文字") >= 0) s += 1.5;
        return { fam: fm, rec: rec, s: s };
      });
      var ok = recs.filter(function (r) { return r.rec.pick; }).sort(function (a, b2) { return b2.s - a.s; });
      var bad = recs.filter(function (r) { return !r.rec.pick; });
      html += '<h3 class="picker-task">' + esc(TASKS[task]) + "</h3>";
      if (!ok.length) html += '<p>这台设备上没有能跑的' + esc(TASKS[task]) + "模型。</p>";
      ok.slice(0, 3).forEach(function (r, i) { html += card(r.fam, r.rec, dev, st.prefs, i + 1); });
      if (ok.length > 3) {
        html += '<p class="rec-meta">其他也能跑：' + ok.slice(3).map(function (r) {
          return esc(r.fam.name) + "（" + esc(r.rec.pick.v.label) + "，" + LEVEL[r.rec.pick.e.level].text + "）";
        }).join("、") + "。</p>";
      }
      if (bad.length) {
        html += '<p class="rec-meta">跑不动：' + bad.map(function (r) {
          var min = r.rec.rows.filter(function (x) { return x.e.need; }).sort(function (a, c) { return a.e.need - c.e.need; })[0];
          return esc(r.fam.name) + (min ? "（最小版本约需 " + gb(min.e.need) + "）" : "");
        }).join("、") + "。</p>";
      }
    });
    out.innerHTML = html;
    renderCustom();
  }

  function renderCustom() {
    var box = $("custom-result");
    if (!box || !lastState) return;
    var size = parseFloat($("custom-size").value);
    if (!(size > 0)) { box.innerHTML = '<p class="rec-meta">填上扩散模型文件的大小，就能估算这台设备能不能跑。</p>'; return; }
    var te = parseFloat($("custom-te").value) || 0;
    var kind = $("custom-kind").value;
    var fam = { id: "custom", act: kind === "video" ? 5 : 2.5, te: { "default": [{ size: te }] }, vae: [{ size: 0.3 }] };
    var name = $("custom-name").value.trim() || "这个模型";
    var isFp8 = /fp8|e4m3|e5m2/i.test(name);
    var e = estimate(fam, { dit: size, noApple: isFp8, q: 1 }, lastState.dev);
    var lv = LEVEL[e.level];
    box.innerHTML = '<div class="rec"><div class="rec-tags"><strong>' + esc(name) + '</strong> <span class="pill ' + lv.cls + '">' + lv.text + "</span></div>" +
      memBar(e) + (e.reason ? '<p class="rec-meta">' + esc(e.reason) + "。</p>" : "") +
      '<p class="rec-meta">按扩散模型 ' + gb(size) + "、文本编码器 " + gb(te) + "、运行开销约 " + gb(fam.act) + " 估算。</p></div>";
  }

  /* 恢复上次的输入 */
  var saved = load();
  if (saved) {
    var radio = form.querySelector("input[name=dtype][value=" + saved.dtype + "]");
    if (radio) radio.checked = true;
    if (saved.nv) $("nv-gpu").value = saved.nv;
    if (saved.amd) $("amd-gpu").value = saved.amd;
    if (saved.gen) $("nv-gen").value = saved.gen;
    if (saved.vram) $("vram").value = saved.vram;
    if (saved.ram) $("ram").value = saved.ram;
    if (saved.chip) $("mac-chip").value = saved.chip;
    if (saved.mem) $("mac-mem").value = saved.mem;
    if (saved.tasks) Array.prototype.forEach.call(form.querySelectorAll("input[name=task]"), function (x) { x.checked = saved.tasks.indexOf(x.value) >= 0; });
    var pr = form.querySelector("input[name=pref][value=" + (saved.pref || "balance") + "]");
    if (pr) pr.checked = true;
    $("commercial").checked = !!saved.commercial;
    $("chinese").checked = !!saved.chinese;
  } else {
    presetVram();
  }

  form.addEventListener("change", function (ev) {
    if (ev.target.id === "nv-gpu" || ev.target.id === "amd-gpu" || ev.target.name === "dtype") presetVram();
    render();
  });
  form.addEventListener("input", function (ev) { if (ev.target.type === "number" || ev.target.type === "text") render(); });
  form.addEventListener("submit", function (ev) { ev.preventDefault(); render(); });
  var cform = $("custom-form");
  if (cform) {
    cform.addEventListener("input", renderCustom);
    cform.addEventListener("change", renderCustom);
    cform.addEventListener("submit", function (ev) { ev.preventDefault(); renderCustom(); });
  }

  /* 「问 Agent」：把推荐依据交给站内 Agent */
  out.addEventListener("click", function (ev) {
    var btn = ev.target.closest("[data-ask]");
    if (!btn || !lastState) return;
    var fam = FAMILIES.filter(function (x) { return x.id === btn.getAttribute("data-ask"); })[0];
    var rec = recommend(fam, lastState.dev);
    var lines = rec.rows.map(function (r) {
      return "- " + r.v.label + "：扩散模型约 " + gb(r.v.dit) + "，运行约需 " + (r.e.need ? gb(r.e.need) : "—") + "，" + LEVEL[r.e.level].text;
    }).join("\n");
    var detail = "设备：" + devLabel(lastState.dev) + "\n模型：" + fam.name + "\n推荐版本：" + rec.pick.v.label + "（" + LEVEL[rec.pick.e.level].text + "）\n" +
      "说明：" + fam.note + "\n许可：" + fam.license + "\n各版本估算：\n" + lines;
    var q = "为什么我的设备（" + devLabel(lastState.dev) + "）推荐 " + fam.name + " 的 " + rec.pick.v.label + " 版本？要怎么下载和使用？";
    if (window.ComfyAgent) window.ComfyAgent.ask(q, { selection: detail, section: "模型选择计算器 · " + fam.name, keywords: [fam.name, rec.pick.v.prec === "fp8" ? "fp8" : "GGUF"] });
  });

  render();
})();
