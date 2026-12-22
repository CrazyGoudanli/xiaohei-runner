# 小黑环游记：公路狂飙 (Xiaohei Road Trip Runner)

一款基于 **Three.js (WebGL)** 打造的《地铁跑酷》风格网页端 3D 限时跑酷游戏，直接托管于 **GitHub Pages**，支持电脑键盘与手机触屏即点即玩。

## 故事与核心玩法

主人公 **“小黑”** 性格豪迈，平时喜欢到处旅游，偶尔骑上爱车摩托在公路上兜风。

1. **限时冲刺更远里程**：开局自带 `45.0s` 旅途倒计时，小黑自动向前奔跑，随距离推进依次穿越 **G66 椰风阳光海岸 → G318 落日红岩峡谷 → N88 霓虹小镇夜市**。
2. **补给美食续命**：沿途可拾取 **冰爽可乐 (+4.0s)**、**豪迈烤鸡翅 (+5.0s)**、**双层大汉堡 (+6.5s)**，连续拾取享有连吃加成，并触发小黑**振臂跳跃欢呼**动作。
3. **载具无敌狂飙**：沿途刷新 **摩托车 (+6.0s)** 与 **敞篷跑车 (+8.0s)**，拾取后恢复时间并进入**高速无敌冲刺状态**，可直接将拦路障碍撞飞并获得额外里程奖励。
4. **拦路危机扣时**：公路上会出现奔袭的**恶犬**、横穿车道的**坏猫咪**以及**路面坑洼/施工路障**；未避开或未跳过将扣减 `-6.0s` 时间，并触发小黑**踉跄险些摔倒**的动作反馈。

## 操作方式

- **电脑端**：`A / D` 或 `← / →` 左右变道 · `W / ↑ / 空格` 跳跃 · `S / ↓` 俯冲快速落地与翻滚
- **手机端**：左右滑动变道 · 上滑跳跃 · 下滑俯冲翻滚

## 开源 3D 模型资产来源与致谢 (Credits)

- **主角“小黑” (`models/xiaohei.glb`)**：由用户提供的角色原始模型经 Blender 网格缝合减面、贴图压缩与人形骨骼绑定动作烘焙生成（含 `Idle`、`Run`、`Jump`、`Cheer`、`Stumble`、`RideMoto` 六组骨骼动画）。
- **补给食物 (`cola.glb`, `burger.glb`, `turkey.glb`, `chicken_wing.glb`)**：
  - [Kenney Food Kit v1.2](https://kenney.nl/assets/food-kit) — **CC0 1.0 Public Domain**
  - CodePawl 3D Atlas (`jam-ready-assets`) — **CC0 1.0 Public Domain**
- **载具与路障 (`motorcycle.glb`, `car_sports.glb`, `car_convertible.glb`, `barrier.glb`, `cone.glb`)**：
  - [Kenney Starter Kit Racing](https://github.com/KenneyNL/Starter-Kit-Racing) / [Kenney Car Kit](https://kenney.nl/assets/car-kit) / [Kenney City Kit (Roads)](https://kenney.nl/assets/city-kit-roads) — **CC0 1.0 Public Domain**
- **动物与旅途场景资产 (`dog_husky.glb`, `dog_wolf.glb`, `pothole_pit.glb`, `palm_tree.glb`, `autumn_tree.glb`, `green_tree.glb`, `rock.glb`, `streetlight.glb`, `road_sign.glb`, `shop_building.glb`, `bad_cat.glb`, `calico_cat.glb`)**：
  - [Quaternius Low-Poly & Animated Animal Packs](https://quaternius.com/) — **CC0 1.0 Public Domain**
  - Open Low-Poly Pet Models (`ir-engine-assets-basic`) — Open-source free 3D assets
- **3D 渲染引擎**：[Three.js r170](https://threejs.org/) — **MIT License**
