# 内容生成接入说明

Worker 可以检索素材库、生成图片和短视频。生成能力全部来自第三方服务，本仓库只有适配代码和测试：素材来自 Pixabay，图片和视频通过 fal.ai、OpenAI 或硅基流动生成。

## 怎么用

在任务里直接说要什么，例如：

- 「为德国经销商开发项目找几张工业阀门的素材照片」
- 「生成一张新品发布的主视觉海报」
- 「帮我为这个产品制作一个 30 秒的社交媒体宣传视频，竖屏」

只有用户指令里提到素材、图片或视频时才会调用对应工具，项目资料和邮件内容不会触发生成。生成图片和视频会计费，默认每次都要审批，审批框会显示服务商、模型和档位。完成后可以下载结果清单，并点击「查看图片」「查看视频」打开结果。

## 三种配置

| 方式 | 配置 | 效果 |
|---|---|---|
| 演示 | 不建 `.env.content` | 返回演示结果，不联网、不计费 |
| 只接素材库 | 填 `PIXABAY_KEY` | 真实检索 Pixabay，生成仍为演示 |
| 全部接入 | 再填 `FAL_KEY` | 真实生成图片和视频，按次计费 |
| 用 OpenAI | 填 `OPENAI_API_KEY` | GPT Image 生成图片，Sora 生成视频，文件保存在本机 |
| 用硅基流动 | 填 `SILICONFLOW_KEY` | 用硅基流动生成，新用户有免费额度 |

填了多个时按 fal.ai、OpenAI、硅基流动的顺序选，用 `X2_CONTENT_PROVIDER` 指定。

复制 `content.env.example` 为 `.env.content`，填写后重启工作台。启动窗口会显示当前接入的服务。

## 档位

`X2_CONTENT_TIER` 对应会上提出的三种推荐模式。切换档位只换 fal.ai 上的模型，不改代码。

| 档位 | 图片 | 视频 |
|---|---|---|
| economy 经济 | `fal-ai/flux/schnell` | `fal-ai/ltx-video` |
| balanced 均衡（默认） | `fal-ai/flux/dev` | `fal-ai/minimax/hailuo-02/standard/text-to-video` |
| performance 性能 | `fal-ai/flux-pro/v1.1` | `fal-ai/kling-video/v2.1/master/text-to-video` |

OpenAI 三档：经济用 `gpt-image-1-mini` 低质量、`sora-2` 4 秒；均衡用 `gpt-image-1` 中等质量、`sora-2` 8 秒；性能用 `gpt-image-1` 高质量、`sora-2-pro` 8 秒。Sora 只支持横屏和竖屏，方形会改为横屏。OpenAI 直接返回文件，保存在 `.local/content/`，工作台点「查看图片」「查看视频」打开。

硅基流动三档的图片分别用 `black-forest-labs/FLUX.1-schnell`、`Kwai-Kolors/Kolors`、`black-forest-labs/FLUX.1-dev`，视频都用 `Wan-AI/Wan2.2-T2V-A14B`，可用 `X2_SF_IMAGE_MODEL`、`X2_SF_VIDEO_MODEL` 覆盖。视频接口是 `video/submit` 提交、`video/status` 查询。

模型 ID 和参数以 fal.ai、硅基流动官网为准，上线前需要逐个核对。可以用 `X2_FAL_IMAGE_MODEL`、`X2_FAL_VIDEO_MODEL` 覆盖。价格以服务商账单为准，测试时先小额充值。

## 执行方式

1. 模型按工具规范给出参数（英文提示词、尺寸或画幅），服务端校验后写入 `x2_content_job`，事务提交后才调用服务商。
2. fal.ai 走队列接口：提交任务拿到请求号，轮询状态，完成后取结果。图片最多等 3 分钟，视频最多等 15 分钟。
3. 等待期间其他项目照常执行。停止工单会中止本地等待，服务商处可能仍在运行。
4. 结果清单记录服务商、模型、请求号、用时和结果链接，方便核对成本。

## 安全规则

- 密钥只在 `.env.content` 和服务进程内存中，不进入页面、日志、工单或模型上下文。
- 只跟随 `queue.fal.run` 上的队列地址，结果链接必须是 https。
- 生成失败、超时或服务重启都不自动重试，避免重复计费。重启时未完成的生成标记为失败，请到服务商后台核对。

## 目前的限制

- 视频为文生视频，还不能用产品图生成视频，也没有字幕、Logo 和片头片尾模板。
- 结果是服务商的临时链接，没有下载到本机保存。Pixabay 要求不要长期直接引用其链接。
- 按预算自动推荐档位还没做，目前手动选择档位。
- 费用没有自动统计，需要对照服务商账单记录。
