# Changelog

## [0.4.0](https://github.com/senvir/senvir-mail/compare/v0.3.0...v0.4.0) (2026-12-10)


### Features

* 下拉框改用组件库样式 ([#20](https://github.com/senvir/senvir-mail/issues/20)) ([b286a06](https://github.com/senvir/senvir-mail/commit/b286a0634c6899a354a3865ffb6a0dd2800d5efd))
* 匿名邮箱、未认领邮件和新邮件实时推送 ([0923947](https://github.com/senvir/senvir-mail/commit/0923947b0bb6c7cc5ec61f8235d2687ae84d5f5a))
* 后台列表、侧栏和读信区的一批界面改进 ([#22](https://github.com/senvir/senvir-mail/issues/22)) ([1f0a408](https://github.com/senvir/senvir-mail/commit/1f0a408e187fe28882d1297765ffa1881c57ea9d))
* 换上新标志，替换原来的 "@" 键帽 ([7ca29f8](https://github.com/senvir/senvir-mail/commit/7ca29f84526c413df24aa7b5e214ad1d59011571))
* 支持添加到手机主屏幕（图标和 manifest） ([e22565f](https://github.com/senvir/senvir-mail/commit/e22565f8920604bcb250b3e3af2165f7a29758d0))
* 界面中的产品名统一为 SenvirMail ([09e104b](https://github.com/senvir/senvir-mail/commit/09e104bb1da964c34c6fce9509df318b5184282a))
* 管理后台：登录、域名和长期邮箱管理、收信与收件箱 ([b12f6f0](https://github.com/senvir/senvir-mail/commit/b12f6f08e1e08ad7ece3a903881a38d42ce0489d))
* 识别邮件里的验证链接，列表行高固定，设置页显示版本号 ([8c7959d](https://github.com/senvir/senvir-mail/commit/8c7959db97d56237535845680fb4952986fc57ee))
* 邮件行改为多行显示，验证码移到右下角、点一下复制 ([a5fdd60](https://github.com/senvir/senvir-mail/commit/a5fdd60a88084153ffd228c062eecd7155dd71be))
* 附件存储、大邮件和自动清理，设置页改为分页签 ([f42bb2b](https://github.com/senvir/senvir-mail/commit/f42bb2baa57f1be53c6f16153b5d86a80ef3a82d))
* 页面外壳和键帽主题，支持深浅色和中英文切换 ([d2f1c5a](https://github.com/senvir/senvir-mail/commit/d2f1c5a0dab0b27afff83b62586d3608405b6920))
* 首次设置引导和自动配置收信，支持转发和两步验证 ([2b9f004](https://github.com/senvir/senvir-mail/commit/2b9f00448ae72ad38ce0e53f7fdf618a6f5dc097))


### Bug Fixes

* 窄屏上设置页签改成换行，避免最后一个被挤出屏幕 ([#19](https://github.com/senvir/senvir-mail/issues/19)) ([e0e5270](https://github.com/senvir/senvir-mail/commit/e0e5270d644c678c923c0e84258e8108865c09a7))
* 能点的按钮恢复手指光标 ([5453f2c](https://github.com/senvir/senvir-mail/commit/5453f2c855fd80eb2526be1eef216c4faea84770))
* 被中间件拒绝的请求保留原本的状态码，不再报 500 ([c438543](https://github.com/senvir/senvir-mail/commit/c438543d28f1fd91c9b33955a8ac1b82326c1e83))
* 设置页的页签与内容顶端对齐，滚动时页签停在顶上 ([0428d9a](https://github.com/senvir/senvir-mail/commit/0428d9a18501beb02b33f86266744ec7c3a8f347))
* 调整过数据库上限时，存储页不再把它说成免费套餐的额度 ([3729dac](https://github.com/senvir/senvir-mail/commit/3729dac9b028daf4ebc73588d79b472219f02519))
* 部署、创建密钥和重新部署的说明改用 Cloudflare 当前的按钮名称 ([0beea23](https://github.com/senvir/senvir-mail/commit/0beea239e96b9d1be8914a1a445bd48caa6de8ce))

## [0.3.0](https://github.com/senvir/senvir-mail/compare/v0.2.0...v0.3.0) (2026-12-10)


### Features

* 换上新标志，替换原来的 "@" 键帽 ([7ca29f8](https://github.com/senvir/senvir-mail/commit/7ca29f84526c413df24aa7b5e214ad1d59011571))

## [0.2.0](https://github.com/senvir/senvir-mail/compare/v0.1.0...v0.2.0) (2026-12-09)


### Features

* 下拉框改用组件库样式 ([#20](https://github.com/senvir/senvir-mail/issues/20)) ([b286a06](https://github.com/senvir/senvir-mail/commit/b286a0634c6899a354a3865ffb6a0dd2800d5efd))
* 后台列表、侧栏和读信区的一批界面改进 ([#22](https://github.com/senvir/senvir-mail/issues/22)) ([1f0a408](https://github.com/senvir/senvir-mail/commit/1f0a408e187fe28882d1297765ffa1881c57ea9d))


### Bug Fixes

* 窄屏上设置页签改成换行，避免最后一个被挤出屏幕 ([#19](https://github.com/senvir/senvir-mail/issues/19)) ([e0e5270](https://github.com/senvir/senvir-mail/commit/e0e5270d644c678c923c0e84258e8108865c09a7))

## 0.1.0 (2026-12-07)


### Features

* 匿名邮箱、未认领邮件和新邮件实时推送 ([0923947](https://github.com/senvir/senvir-mail/commit/0923947b0bb6c7cc5ec61f8235d2687ae84d5f5a))
* 支持添加到手机主屏幕（图标和 manifest） ([e22565f](https://github.com/senvir/senvir-mail/commit/e22565f8920604bcb250b3e3af2165f7a29758d0))
* 界面中的产品名统一为 SenvirMail ([09e104b](https://github.com/senvir/senvir-mail/commit/09e104bb1da964c34c6fce9509df318b5184282a))
* 管理后台：登录、域名和长期邮箱管理、收信与收件箱 ([b12f6f0](https://github.com/senvir/senvir-mail/commit/b12f6f08e1e08ad7ece3a903881a38d42ce0489d))
* 识别邮件里的验证链接，列表行高固定，设置页显示版本号 ([8c7959d](https://github.com/senvir/senvir-mail/commit/8c7959db97d56237535845680fb4952986fc57ee))
* 邮件行改为多行显示，验证码移到右下角、点一下复制 ([a5fdd60](https://github.com/senvir/senvir-mail/commit/a5fdd60a88084153ffd228c062eecd7155dd71be))
* 附件存储、大邮件和自动清理，设置页改为分页签 ([f42bb2b](https://github.com/senvir/senvir-mail/commit/f42bb2baa57f1be53c6f16153b5d86a80ef3a82d))
* 页面外壳和键帽主题，支持深浅色和中英文切换 ([d2f1c5a](https://github.com/senvir/senvir-mail/commit/d2f1c5a0dab0b27afff83b62586d3608405b6920))
* 首次设置引导和自动配置收信，支持转发和两步验证 ([2b9f004](https://github.com/senvir/senvir-mail/commit/2b9f00448ae72ad38ce0e53f7fdf618a6f5dc097))


### Bug Fixes

* 能点的按钮恢复手指光标 ([5453f2c](https://github.com/senvir/senvir-mail/commit/5453f2c855fd80eb2526be1eef216c4faea84770))
* 被中间件拒绝的请求保留原本的状态码，不再报 500 ([c438543](https://github.com/senvir/senvir-mail/commit/c438543d28f1fd91c9b33955a8ac1b82326c1e83))
* 设置页的页签与内容顶端对齐，滚动时页签停在顶上 ([0428d9a](https://github.com/senvir/senvir-mail/commit/0428d9a18501beb02b33f86266744ec7c3a8f347))
* 调整过数据库上限时，存储页不再把它说成免费套餐的额度 ([3729dac](https://github.com/senvir/senvir-mail/commit/3729dac9b028daf4ebc73588d79b472219f02519))
* 部署、创建密钥和重新部署的说明改用 Cloudflare 当前的按钮名称 ([0beea23](https://github.com/senvir/senvir-mail/commit/0beea239e96b9d1be8914a1a445bd48caa6de8ce))
