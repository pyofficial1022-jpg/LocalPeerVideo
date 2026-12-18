# Architecture and Signaling Flow

## Components

- **React Native UI (`App.tsx`)**: mode selection, host/client workflow,
  permission requests, call controls, and video previews.
- **React Native WebRTC**: camera/microphone capture, RTCPeerConnection,
  SDP/ICE negotiation, and native Android video rendering.
- **Kotlin `LocalPeerModule`**: React Native bridge, JSON envelope routing,
  NSD registration/discovery, lifecycle events, and native control events.
- **Kotlin `LocalPeerServer`**: host-side `ServerSocket`, client acceptance,
  and a single active client reader/writer.
- **Kotlin `LocalPeerClient`**: client-side TCP connection and reader/writer.

## Signaling Flow

1. Host starts `LocalPeerServer` on port 47654.
2. Host creates a unique room ID and registers `_localpeer._tcp.` with NSD.
3. Client discovers the service or enters the host IP and port.
4. Client opens a TCP socket to the host.
5. Client requests a call; host receives `onIncomingCall`.
6. Host accepts; the client receives `onCallAccepted`.
7. Client creates an SDP offer and sends it through the TCP signaling channel.
8. Host receives the offer, creates an SDP answer, and sends it back.
9. Both sides exchange ICE candidates in the same channel.
10. WebRTC establishes direct media flow using local host candidates.

## Message Envelope

```json
{
  "type": "signal",
  "payload": "{\"type\":\"offer\",\"sdp\":\"...\"}"
}
```

Call control uses the same envelope:

- `callRequest`
- `callAccepted`
- `callRejected`
- `callEnded`

## Resource Ownership

The React Native layer owns media stream objects and peer connection state.
The Kotlin layer owns TCP sockets and NSD listeners. `cleanupCall()` closes
the peer connection and releases media. `stopLocalServer()` closes the server
socket and unregisters NSD. `disconnect()` closes the client socket.

## Failure Behavior

- TCP failure rejects `connectToHost()` and emits `onError`.
- Unexpected disconnect emits `onConnectionStatus` with `disconnected`.
- The host server remains listening after a client disconnect.
- The client reconnect action uses the last successful IP/port.
- Invalid or unknown signaling messages emit `onError`.
- Missing permissions prevent media creation and show a status message.
