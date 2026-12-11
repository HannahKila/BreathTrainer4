# Breathe Trainer

一个呼吸训练装置：用 Arduino 上的气压传感器读取吹气力度，配合网页 App 做呼吸练习和小游戏。电脑通过 USB 读取传感器，再实时转发给同一局域网里的手机，所以电脑和手机可以同时看到同一份呼吸数据。

## 页面链接

先在电脑上运行 `npm run dev`（见下方「运行」），然后打开：

| 页面 | 地址 | 用途 |
| --- | --- | --- |
| 电脑端 App | http://localhost:5173/ | 主界面，USB 连着 Arduino 的这台电脑上打开 |
| 手机端 App | http://&lt;电脑局域网 IP&gt;:5173/ | 同一个 App，在手机上打开，呼吸数据实时同步 |
| 手机遥控 | http://&lt;电脑局域网 IP&gt;:5173/#remote | 长按按钮，远程控制电脑上的 Seed Drift 游戏 |

`npm run dev` 启动后，终端里 `Network:` 那一行就是电脑的局域网地址（例如 `http://10.x.x.x:5173/`）。手机和电脑需要连同一个 Wi-Fi，并关闭 VPN。

## 功能

- **Welcome**：设备卡片，显示电量和连接状态。
- **Home**：今日训练入口（Start now）、可展开的历史记录、课程卡片。
- **训练（Session）**：跟着参考曲线吹气，实时画出你的呼吸曲线。计时从第一口气开始，结束后给出时长和稳定度（Stability，前 2 秒不计）。
- **Train · Seed Drift**：呼吸控制的小游戏。吹气让蒲公英种子上浮，放松就下落，躲开植物和藤蔓，越飞越快。没有设备时可以按住空格或按住画面来玩。
- **Rank**：按游戏距离排名（今天 / 本周 / 全部），附带成绩趋势曲线。目前没有服务器，排行榜里的其他玩家是演示数据。
- **Device**：产品渲染图、灵敏度调节、Ping、采样率、端口，以及充电按钮。

## 硬件

- Arduino UNO R4 WiFi
- 气压传感器：信号线接 **A0**
- 电量指示 LED：长脚（+）→ **D7**，短脚 → 330Ω–1kΩ 电阻 → GND

电量灯（演示用，没有真实电池）：

| 状态 | 灯 | App 显示 |
| --- | --- | --- |
| 开机 | 不亮 | Good |
| 使用 1 分钟后 | 闪烁 | Low · charge me |
| 点 Device 页的充电按钮 | 常亮 | Charging |
| 充电 20 秒后 | 熄灭 | Full |

吹气时，板载 12×8 LED 点阵会显示向外扩散的波纹，吹得越用力波纹越快。

## 运行

1. 用 Arduino IDE（或 arduino-cli）把 `arduino/breathTrainerUsb/breathTrainerUsb.ino` 上传到板子。
2. 安装并启动网页：

   ```bash
   npm install
   npm run dev
   ```

3. USB 插着 Arduino，打开上面的页面链接。开发服务器会自动找到串口。如果找不到，可以手动指定：

   ```bash
   SENSOR_PORT=/dev/cu.usbmodemXXXX npm run dev
   ```

注意：上传 Arduino 程序前要先停掉 `npm run dev`，因为它会占用串口。传感器上电后的前 2 秒用来校准，这段时间不要吹气。

Windows 需要额外运行一次 `npm install serialport`。

## 项目结构

```
arduino/
  breathTrainerUsb/     USB 版本固件：读取气压、电量灯、LED 点阵动画
  breathTrainerWifi/    WiFi 版本固件（密码放在 arduino_secrets.h，已 gitignore）
sensor-bridge.js        Vite 插件：读串口，用 SSE 把数据广播给所有页面，并转发 App 发给板子的指令
src/
  App.jsx               主界面、训练逻辑、传感器数据处理
  HomePage.jsx          首页
  GamePage.jsx          Seed Drift 小游戏
  RankPage.jsx          排行榜
  DevicePage.jsx        设备页
  WelcomePage.jsx       开始页
  RemotePage.jsx        手机遥控页
  storage.js            本地存储（历史记录、游戏成绩、个人设置）
public/device.png       产品渲染图
```

## 技术

React 19 · Vite 8 · Canvas 2D · Server-Sent Events · Arduino（Renesas UNO R4）
字体：[Outfit](https://fonts.google.com/specimen/Outfit)
