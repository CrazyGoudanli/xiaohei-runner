# 小黑环游记：公路狂飙 (XIAOHEI : LEONIDA ROAD TRIP)

基于 **Three.js (WebGL2 HDR + UnrealBloom + PMREM 环境反射)** 打造的 **GTA 6 (Vice City / Leonida 海滨大道) 美学风格** 网页端 3D 限时跑酷竞速游戏。直接托管于 **GitHub Pages**，100% 本地化打包（含中英文游戏字体、后处理管线与 39 个 3D `.glb` 模型，零外链 CDN 阻塞），支持电脑键盘与手机触屏即开即玩。

- **在线畅玩地址**：https://crazygoudanli.github.io/xiaohei-runner/

## 次世代重制亮点

1. **GTA 6 迈阿密海滨光影与高密度立体世界**：
   - **程序化多赛段 HDRI 环境反射 (`PMREMGenerator`) + `UnrealBloomPass` 电影级辉光 + 边缘速度色散**。
   - **三大动态过渡赛段**：**G66 迈阿密海滨黄金晚霞**（巨型落日、体积流云、24K 碎金波光 Gerstner 海浪）→ **G318 66号红岩烈日峡谷** → **N88 霓虹不夜城午夜大道**（闪烁星空弯月、霓虹海面反射与亮灯酒店群）。
   - **立体海岸街区与天际线**：`1024×1024` 湿润水洼镜面反光柏油高速公路、发光猫眼道钉、Art-Deco 装饰艺术度假酒店与雕花阳台、双排随风摇曳皇家椰林、街边停靠迈阿密巡逻警车/出租车/跑车、每 90 米跨路高速龙门架，以及远海海湾 30 栋发光 **Vice City 摩天大楼天际线**。
2. **主角“小黑” 7 组骨骼动作与 PBR 精修**：
   - 无缝焊接减面 + 18K 金丝眼镜/耳环高光材质，内置 `Idle`、`Run`、`Jump`、`Slide`（贴地滑铲）、`Cheer`（高举双臂振臂欢呼）、`Stumble`（踉跄险摔）、`RideMoto`（跨骑驾驶）7 组骨骼动画。
3. **四向立体跑酷 + 极限擦肩 + 铁骑超跑无敌狂飙**：
   - **美食续命**：可乐 (`+4.0s`)、豪迈烤鸡翅 (`+5.0s`)、双层大汉堡 (`+6.5s`) 及跨越障碍上空的**抛物线美食彩虹桥**，触发小黑欢呼与星芒爆发。
   - **载具氮气过载**：全息底座刷新 **巡航重机 (`+6.0s`)** 与 **敞篷超跑 (`+8.0s`)**，配备清漆车漆、氙气前大灯、**贯穿式发光尾灯长曝光流光拉丝**与**马赫激波氮气尾焰**，无敌撞飞一切拦路障碍并触发 `40ms` 微顿帧打击感！
   - **立体危机与极限擦肩 (`⚡ +1.2s`)**：迎面猛扑的骨骼动画**恶犬**、跨道跳跃巡逻的**坏猫咪**、**塌陷路面深坑**，以及必须按 `S / ↓` 贴地滑铲钻过的**高架限高警示横梁**；惊险擦肩闪避可额外赢得 `+1.2s` 时间奖励！
4. **五轨 Synthwave 合成器配乐与 V-Twin / V8 随速声浪**：
   - Web Audio 高精度 Lookahead 调度器 + 1.6s 立体声卷积混响 + 乒乓延迟，实时演绎五轨迈阿密日落 Synthwave 动态变速配乐；搭配哈雷 45° V-Twin 双缸与十字曲轴 V8 涡轮泄压随速引擎声浪。
5. **本地开源竞速字体与 GTA 斜切霓虹 UI**：
   - 内嵌开源简体中文斜体黑体 **得意黑 (Smiley Sans)** + `Russo One` + `Chakra Petch` + `Teko`，非对称杂志封面布局、五格反应堆倒计时、六档变色数字时速表与海报级战绩结算页。
6. **纯网页端摄像头手部体感操控（MediaPipe HandLandmarker）**：
   - 本地化集成 Google `@mediapipe/tasks-vision` WebAssembly + WebGL GPU 加速单手 **21 点 3D 骨骼实时追踪**（按需懒加载，视频流 100% 本地显卡内存运算不上传）。
   - **四向瞬时脉冲挥手 + 原点感知防回手误触锁**：手掌向上挥跳跃、向下挥滑铲/急坠、向左/向右挥变道，收手回中绝不反向误触；支持封面/结算页**隔空上挥点火开跑**及三档灵敏度切换（`标准 / 高敏 / 防误触`）。

## 操作方式

- **体感操控**：点击封面「体感操控」或按 `C` 键开启摄像头 → **向上挥手** 跳跃（封面/结算页隔空开局）· **向下挥手** 滑铲/急坠 · **向左/向右挥手** 变道
- **电脑端**：`A / D` 或 `← / →` 变道 · `W / ↑ / 空格` 跳跃 · `S / ↓` 贴地滑铲 / 空中快速俯冲 · `C` 开关体感 · `M` 静音 · `P / Esc` 暂停
- **手机端**：屏幕左右滑动变道 · 上滑跳跃 · 下滑贴地滑铲

## 开源资产与字体致谢 (Credits)

- **3D 场景、载具、食物与动物模型**：[Kenney.nl](https://kenney.nl/) (CC0 1.0)、[KayKit](https://kaylousberg.itch.io/) (CC0 1.0)、[Quaternius](https://quaternius.com/) (CC0 1.0)、CodePawl 3D Atlas (CC0 1.0) 及 Open Low-Poly Pet Models。
- **手部体感视觉识别**：[Google AI Edge MediaPipe (`@mediapipe/tasks-vision`)](https://github.com/google-ai-edge/mediapipe) (Apache-2.0 License)。
- **开源字体**：[得意黑 Smiley Sans](https://github.com/atelier-anchor/smiley-sans) (OFL-1.1)、`Russo One` / `Chakra Petch` / `Teko` (OFL-1.1)。
- **渲染引擎**：[Three.js r170](https://threejs.org/) (MIT License)。
