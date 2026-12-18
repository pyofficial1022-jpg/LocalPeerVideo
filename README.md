# Local Peer Video

Android-only React Native + Kotlin application for direct peer-to-peer video and
audio calling over one local Wi-Fi network or hotspot. It has no cloud backend,
Firebase, hosted signaling service, STUN server, or TURN server.

## How It Works

One device starts a Kotlin `ServerSocket` host and advertises it with Android NSD.
The other device discovers the host or enters its IP address and connects over
TCP. The Kotlin module exchanges JSON signaling envelopes over that TCP link.
After the call is accepted, React Native WebRTC negotiates the WebRTC session
and sends media directly between devices.

```mermaid
sequenceDiagram
    participant C as Client React Native
    participant CN as Client Kotlin Module
    participant HN as Host Kotlin Module
    participant H as Host React Native
    C->>CN: connectToHost(ip, port)
    CN->>HN: TCP connection
    C->>CN: startVideoCall()
    CN->>HN: callRequest
    HN->>H: onIncomingCall
    H->>HN: acceptCall()
    HN->>CN: callAccepted
    C->>CN: sendSignalingMessage(offer)
    CN->>HN: signal(offer)
    HN->>H: onSignalingMessage(offer)
    H->>HN: sendSignalingMessage(answer)
    HN->>CN: signal(answer)
    C-->>H: Direct WebRTC audio/video
    H-->>C: Direct WebRTC audio/video
```

The host is a signaling server only. WebRTC media is peer-to-peer. The Android
host does not relay audio or video.

## Requirements

- Windows or macOS with Android Studio
- JDK 17
- Android SDK Platform 35
- Android SDK Build Tools 35
- Android NDK `27.1.12297006`
- Node.js 18 or newer
- Two physical Android devices (Android 7/API 24 or newer)
- Both devices on the same Wi-Fi network or hotspot

## Setup

```powershell
cd D:\Assignment\LocalPeerVideo
npm install
```

Open `android/` in Android Studio once so Gradle can resolve SDK components.
Configure `ANDROID_HOME` and `JAVA_HOME`, then run:

```powershell
npx react-native run-android
```

For a standalone APK that does not require Metro:

```powershell
cd android
$env:JAVA_HOME='C:\Program Files\Microsoft\jdk-17.0.21.102-hotspot'
.\gradlew.bat assembleRelease
```

The standalone APK is written to
`android/app/build/outputs/apk/release/app-release.apk`.
The release build embeds the JavaScript bundle, so it can be copied to a phone
and installed without a computer running Metro.

The earlier `app-debug.apk` is a development APK. It loads JavaScript from
Metro and shows "Unable to load script" when it is installed by itself.

## Testing on a Real Device with USB

For development and live JavaScript updates:

1. Enable **Developer options** and **USB debugging** on the Android phone.
2. Connect the phone with USB and accept the debugging prompt.
3. Confirm the device appears:

   ```powershell
   adb devices
   ```

4. Run:

   ```powershell
   npx react-native run-android
   ```

5. Keep the Metro terminal open. React Native will install the debug APK and
   load the JavaScript bundle from Metro.

If the phone is not on the same machine as the Metro server, configure the
device's development server address from the app's developer menu, or use
`adb reverse tcp:8081 tcp:8081` while USB debugging is active.

For testing without USB or Metro, install `app-release.apk` on both phones.

## Two-Device Test

1. Install the APK on both devices.
2. On device A, tap **Start as Host**, then **Start Server**.
3. Keep the host screen open and note the displayed IP and port.
4. On device B, tap **Start as Client**.
5. Tap **Discover Hosts** or enter the host IP and port.
6. Enter the displayed host room ID, then tap **Connect**.
7. Tap **Start Video Call**.
8. On device A, accept the incoming call.
9. Use Switch, Mute, Camera Off, and End on the call screen.

Camera and microphone permissions are requested before media starts. If denied,
open Android app settings and grant them again.

## Native Module API

The Kotlin `LocalPeer` module exposes:

- `startLocalServer(port)`
- `stopLocalServer()`
- `connectToHost(ip, port)`
- `setRoomId(roomId)`
- `disconnect()`
- `discoverHosts()`
- `stopDiscovery()`
- `startVideoCall()`
- `acceptCall()`
- `rejectCall()`
- `sendSignalingMessage(message)`
- `endCall()`
- `switchCamera()`
- `toggleMicrophone()`
- `toggleCamera()`
- `getLocalIpAddress()`

Events include `onServerStarted`, `onConnectionStatus`, `onHostDiscovered`,
`onIncomingCall`, `onCallAccepted`, `onCallRejected`, `onCallEnded`,
`onSignalingMessage`, `onNativeControl`, `onLifecycle`, and `onError`.

## Connection and Lifecycle Handling

- The host accepts reconnections by keeping the `ServerSocket` open after a
  client disconnects.
- The client exposes a reconnect action that uses the last successful host
  address.
- Unexpected TCP disconnects emit `onConnectionStatus` and release the call.
- App background transitions disable the local video track; foreground
  transitions restore it when camera state was enabled.
- Host pause/destroy and app invalidation stop the server, NSD registration,
  discovery, and client socket.
- Ending a call closes the peer connection, stops and releases media tracks,
  clears queued ICE candidates, and removes the current streams.
- Native event listeners are removed on component unmount.

## Dependencies

- `react-native` 0.76.9
- `react-native-webrtc` 155.0.2
- Kotlin 1.9.25
- Android Gradle Plugin from React Native 0.76
- Android `NsdManager` for discovery
- Java `ServerSocket` and `Socket` for local signaling
- Android WebRTC native implementation from `react-native-webrtc`

## Known Limitations

- Android only.
- The devices must be on the same subnet and allow multicast/NSD traffic.
- Android NSD can be blocked by routers, AP isolation, or VPNs. Manual IP
  entry is provided as a fallback.
- Only host ICE candidates are requested by the local WebRTC configuration.
  STUN/TURN is intentionally absent, so routed, VPN, or cross-subnet calls
  may fail.
- The signaling server accepts one active client at a time.
- Android background restrictions can suspend sockets and camera capture.
- The current implementation is a functional technical assignment prototype,
  not a production security boundary. Signaling is not encrypted or authenticated.
- A successful two-device screen recording and final signed release APK are
  hardware/device demonstration artifacts and are not generated by this
  source-only repository.

## Validation

```powershell
npx tsc --noEmit
npm test
npm run lint
cd android
.\gradlew.bat assembleDebug
```
