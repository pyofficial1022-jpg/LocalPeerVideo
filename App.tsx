import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  AppState,
  NativeEventEmitter,
  NativeModules,
  PermissionsAndroid,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  MediaStream,
  RTCIceCandidate,
  RTCPeerConnection,
  RTCSessionDescription,
  RTCView,
  mediaDevices,
} from 'react-native-webrtc';

type Mode = 'host' | 'client';
type CallPhase = 'idle' | 'requesting' | 'incoming' | 'inCall';

type ServerInfo = {
  roomId: string;
  hostIp: string;
  port: number;
};

type HostInfo = {
  name: string;
  host: string;
  port: number;
};

type Candidate = {
  candidate: string;
  sdpMLineIndex?: number | null;
  sdpMid?: string | null;
};

type SignalingMessage =
  | {type: 'offer'; sdp: string}
  | {type: 'answer'; sdp: string}
  | {type: 'candidate'; candidate: Candidate};

type LocalPeerNativeModule = {
  addListener(eventName: string): void;
  removeListeners(count: number): void;
  startLocalServer(port: number): Promise<ServerInfo>;
  stopLocalServer(): void;
  connectToHost(ip: string, port: number): Promise<{hostIp: string; port: number}>;
  setRoomId(roomId: string): void;
  disconnect(): void;
  discoverHosts(): Promise<boolean>;
  stopDiscovery(): void;
  startVideoCall(): void;
  acceptCall(): void;
  rejectCall(): void;
  sendSignalingMessage(message: string): void;
  endCall(): void;
  switchCamera(): void;
  toggleMicrophone(): void;
  toggleCamera(): void;
};

type NativeEvent = {
  message?: string;
  status?: string;
  roomId?: string;
  name?: string;
  host?: string;
  hostIp?: string;
  port?: number;
  action?: string;
  state?: string;
};

const localPeerNative = NativeModules.LocalPeer as
  | LocalPeerNativeModule
  | undefined;

const DEFAULT_PORT = 47654;

function App(): React.JSX.Element {
  const [mode, setMode] = useState<Mode | null>(null);
  const [hostInfo, setHostInfo] = useState<ServerInfo | null>(null);
  const [manualIp, setManualIp] = useState('');
  const [manualPort, setManualPort] = useState(String(DEFAULT_PORT));
  const [manualRoomId, setManualRoomId] = useState('');
  const [discoveredHosts, setDiscoveredHosts] = useState<HostInfo[]>([]);
  const [connected, setConnected] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [callPhase, setCallPhase] = useState<CallPhase>('idle');
  const [incomingRoomId, setIncomingRoomId] = useState('');
  const [statusMessage, setStatusMessage] = useState('Choose Host or Client');
  const [connectionStatus, setConnectionStatus] = useState('idle');
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(true);

  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pendingCandidatesRef = useRef<Candidate[]>([]);
  const connectedHostRef =
    useRef<{ip: string; port: number; roomId: string} | null>(null);
  const modeRef = useRef<Mode | null>(null);
  const micMutedRef = useRef(false);
  const cameraEnabledRef = useRef(true);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  const ensurePeerConnection = useCallback(() => {
    if (peerConnectionRef.current) {
      return peerConnectionRef.current;
    }

    const peerConnection = new RTCPeerConnection({iceServers: []});
    peerConnection.onicecandidate = event => {
      const candidateEvent = event as unknown as {
        candidate?: RTCIceCandidate;
      };
      const candidate = candidateEvent.candidate;
      if (candidate) {
        localPeerNative?.sendSignalingMessage(
          JSON.stringify({
            type: 'candidate',
            candidate: candidate.toJSON(),
          }),
        );
      }
    };
    peerConnection.ontrack = event => {
      const trackEvent = event as unknown as {streams?: MediaStream[]};
      const stream = trackEvent.streams?.[0];
      if (stream) {
        remoteStreamRef.current = stream;
        setRemoteStream(stream);
      }
    };
    peerConnection.onconnectionstatechange = () => {
      setConnectionStatus(peerConnection.connectionState);
    };
    peerConnection.oniceconnectionstatechange = () => {
      setConnectionStatus(peerConnection.iceConnectionState);
    };

    peerConnectionRef.current = peerConnection;
    return peerConnection;
  }, []);

  const cleanupCall = useCallback(() => {
    peerConnectionRef.current?.close();
    peerConnectionRef.current = null;
    pendingCandidatesRef.current = [];

    localStreamRef.current?.getTracks().forEach(track => track.stop());
    localStreamRef.current?.release(true);
    localStreamRef.current = null;
    remoteStreamRef.current?.release(true);
    remoteStreamRef.current = null;

    setLocalStream(null);
    setRemoteStream(null);
    setCallPhase('idle');
    setIncomingRoomId('');
    setMicMuted(false);
    setCameraEnabled(true);
    micMutedRef.current = false;
    cameraEnabledRef.current = true;
  }, []);

  const applyPendingCandidates = useCallback(async () => {
    const peerConnection = peerConnectionRef.current;
    if (!peerConnection) {
      return;
    }
    const pending = pendingCandidatesRef.current.splice(0);
    for (const candidate of pending) {
      await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    }
  }, []);

  const handleSignalingMessage = useCallback(
    async (event: NativeEvent) => {
      if (!event.message) {
        return;
      }
      try {
        const message = JSON.parse(event.message) as SignalingMessage;
        const peerConnection = ensurePeerConnection();

        if (message.type === 'offer') {
          await peerConnection.setRemoteDescription(
            new RTCSessionDescription({
              type: 'offer',
              sdp: message.sdp,
            }),
          );
          await applyPendingCandidates();
          const answer = await peerConnection.createAnswer();
          await peerConnection.setLocalDescription(answer);
          const localDescription = peerConnection.localDescription;
          if (localDescription) {
            localPeerNative?.sendSignalingMessage(
              JSON.stringify({
                type: 'answer',
                sdp: localDescription.sdp,
              }),
            );
          }
        } else if (message.type === 'answer') {
          await peerConnection.setRemoteDescription(
            new RTCSessionDescription({
              type: 'answer',
              sdp: message.sdp,
            }),
          );
          await applyPendingCandidates();
        } else if (message.type === 'candidate') {
          if (peerConnection.remoteDescription) {
            await peerConnection.addIceCandidate(
              new RTCIceCandidate(message.candidate),
            );
          } else {
            pendingCandidatesRef.current.push(message.candidate);
          }
        }
      } catch (error) {
        setStatusMessage(
          error instanceof Error
            ? error.message
            : 'Unable to process signaling message',
        );
      }
    },
    [applyPendingCandidates, ensurePeerConnection],
  );

  const createOffer = useCallback(async () => {
    try {
      const peerConnection = ensurePeerConnection();
      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);
      const localDescription = peerConnection.localDescription;
      if (localDescription) {
        localPeerNative?.sendSignalingMessage(
          JSON.stringify({
            type: 'offer',
            sdp: localDescription.sdp,
          }),
        );
      }
    } catch (error) {
      setStatusMessage(
        error instanceof Error ? error.message : 'Unable to create offer',
      );
    }
  }, [ensurePeerConnection]);

  const startMedia = useCallback(async () => {
    if (localStreamRef.current) {
      return;
    }
    const peerConnection = ensurePeerConnection();
    const stream = await mediaDevices.getUserMedia({
      audio: true,
      video: {
        facingMode: 'user',
        width: {ideal: 1280},
        height: {ideal: 720},
        frameRate: {ideal: 30},
      },
    });
    localStreamRef.current = stream;
    setLocalStream(stream);
    stream.getTracks().forEach(track => {
      peerConnection.addTrack(track, stream);
    });
  }, [ensurePeerConnection]);

  const requestPermissions = useCallback(async () => {
    if (Platform.OS !== 'android') {
      setStatusMessage('Android only');
      return false;
    }
    const result = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.CAMERA,
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
    ]);
    const granted =
      result[PermissionsAndroid.PERMISSIONS.CAMERA] ===
        PermissionsAndroid.RESULTS.GRANTED &&
      result[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] ===
        PermissionsAndroid.RESULTS.GRANTED;
    if (!granted) {
      setStatusMessage('Camera and microphone permissions are required');
    }
    return granted;
  }, []);

  const switchCameraInternal = useCallback(() => {
    localStreamRef.current?.getVideoTracks()[0]?._switchCamera();
  }, []);

  const toggleMicrophoneInternal = useCallback(() => {
    const audioTrack = localStreamRef.current?.getAudioTracks()[0];
    if (!audioTrack) {
      return;
    }
    const muted = !micMutedRef.current;
    audioTrack.enabled = !muted;
    micMutedRef.current = muted;
    setMicMuted(muted);
  }, []);

  const toggleCameraInternal = useCallback(() => {
    const videoTrack = localStreamRef.current?.getVideoTracks()[0];
    if (!videoTrack) {
      return;
    }
    const enabled = !cameraEnabledRef.current;
    videoTrack.enabled = enabled;
    cameraEnabledRef.current = enabled;
    setCameraEnabled(enabled);
  }, []);

  const handleNativeControl = useCallback(
    (event: NativeEvent) => {
      if (event.action === 'switchCamera') {
        switchCameraInternal();
      } else if (event.action === 'toggleMicrophone') {
        toggleMicrophoneInternal();
      } else if (event.action === 'toggleCamera') {
        toggleCameraInternal();
      }
    },
    [switchCameraInternal, toggleCameraInternal, toggleMicrophoneInternal],
  );

  const handleAppStateChange = useCallback((nextState: string) => {
    const videoTrack = localStreamRef.current?.getVideoTracks()[0];
    if (!videoTrack) {
      return;
    }
    videoTrack.enabled =
      nextState === 'active' ? cameraEnabledRef.current : false;
  }, []);

  useEffect(() => {
    if (!localPeerNative) {
      return;
    }
    const emitter = new NativeEventEmitter(localPeerNative);
    const subscriptions = [
      emitter.addListener('onServerStarted', (event: NativeEvent) => {
        setHostInfo({
          roomId: event.roomId ?? '',
          hostIp: event.hostIp ?? event.host ?? '',
          port: event.port ?? DEFAULT_PORT,
        });
        setStatusMessage(`Room ${event.roomId ?? ''} is ready`);
      }),
      emitter.addListener('onConnectionStatus', (event: NativeEvent) => {
        const isConnected = event.status === 'connected';
        setConnected(isConnected);
        setConnectionStatus(event.status ?? 'idle');
        setStatusMessage(event.message ?? event.status ?? 'Connection updated');
        if (!isConnected) {
          cleanupCall();
        }
      }),
      emitter.addListener('onHostDiscovered', (event: NativeEvent) => {
        if (!event.host) {
          return;
        }
        const host: HostInfo = {
          name: event.name ?? event.host,
          host: event.host,
          port: event.port ?? DEFAULT_PORT,
        };
        setDiscoveredHosts(previous => {
          if (
            previous.some(
              item => item.host === host.host && item.port === host.port,
            )
          ) {
            return previous;
          }
          return [...previous, host];
        });
      }),
      emitter.addListener('onIncomingCall', (event: NativeEvent) => {
        setIncomingRoomId(event.roomId ?? '');
        setCallPhase('incoming');
        setStatusMessage('Incoming video call');
      }),
      emitter.addListener('onCallAccepted', () => {
        setCallPhase('inCall');
        setStatusMessage('Call accepted');
        createOffer();
      }),
      emitter.addListener('onCallRejected', () => {
        cleanupCall();
        setStatusMessage('Call rejected');
      }),
      emitter.addListener('onCallEnded', () => {
        cleanupCall();
        setStatusMessage('Call ended');
      }),
      emitter.addListener('onSignalingMessage', handleSignalingMessage),
      emitter.addListener('onNativeControl', handleNativeControl),
      emitter.addListener('onLifecycle', (event: NativeEvent) => {
        handleAppStateChange(event.state ?? 'background');
      }),
      emitter.addListener('onError', (event: NativeEvent) => {
        setStatusMessage(event.message ?? 'Native error');
      }),
    ];

    return () => {
      subscriptions.forEach(subscription => subscription.remove());
    };
  }, [
    cleanupCall,
    createOffer,
    handleAppStateChange,
    handleNativeControl,
    handleSignalingMessage,
  ]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state =>
      handleAppStateChange(state),
    );
    return () => subscription.remove();
  }, [handleAppStateChange]);

  const startHost = useCallback(async () => {
    if (!localPeerNative) {
      setStatusMessage('Native module is unavailable');
      return;
    }
    try {
      const server = await localPeerNative.startLocalServer(DEFAULT_PORT);
      setHostInfo(server);
      setMode('host');
      setStatusMessage(`Room ${server.roomId} is ready`);
    } catch (error) {
      setStatusMessage(
        error instanceof Error ? error.message : 'Unable to start host',
      );
    }
  }, []);

  const stopHost = useCallback(() => {
    localPeerNative?.stopLocalServer();
    cleanupCall();
    setHostInfo(null);
    setConnected(false);
    setMode(null);
    setStatusMessage('Host stopped');
  }, [cleanupCall]);

  const connectHost = useCallback(
    async (ip: string, port: number, roomId: string) => {
      if (!localPeerNative) {
        setStatusMessage('Native module is unavailable');
        return;
      }
      try {
        localPeerNative.setRoomId(roomId);
        await localPeerNative.connectToHost(ip, port);
        connectedHostRef.current = {ip, port, roomId};
        setConnected(true);
        setMode('client');
        setStatusMessage(`Connected to ${ip}:${port}`);
      } catch (error) {
        setStatusMessage(
          error instanceof Error ? error.message : 'Unable to connect',
        );
      }
    },
    [],
  );

  const reconnect = useCallback(async () => {
    const target = connectedHostRef.current;
    if (target) {
      await connectHost(target.ip, target.port, target.roomId);
    }
  }, [connectHost]);

  const disconnectClient = useCallback(() => {
    localPeerNative?.disconnect();
    cleanupCall();
    setConnected(false);
    setMode(null);
    setStatusMessage('Disconnected');
  }, [cleanupCall]);

  const discoverHosts = useCallback(async () => {
    if (!localPeerNative) {
      setStatusMessage('Native module is unavailable');
      return;
    }
    setDiscovering(true);
    setDiscoveredHosts([]);
    try {
      await localPeerNative.discoverHosts();
      setStatusMessage('Searching for hosts...');
    } catch (error) {
      setStatusMessage(
        error instanceof Error ? error.message : 'Discovery failed',
      );
    } finally {
      setDiscovering(false);
    }
  }, []);

  const startCallAsClient = useCallback(async () => {
    if (!localPeerNative) {
      return;
    }
    try {
      const granted = await requestPermissions();
      if (!granted) {
        return;
      }
      await startMedia();
      localPeerNative.startVideoCall();
      setCallPhase('requesting');
      setStatusMessage('Waiting for host to accept...');
    } catch (error) {
      setStatusMessage(
        error instanceof Error ? error.message : 'Unable to start call',
      );
    }
  }, [requestPermissions, startMedia]);

  const acceptIncomingCall = useCallback(async () => {
    if (!localPeerNative) {
      return;
    }
    try {
      const granted = await requestPermissions();
      if (!granted) {
        return;
      }
      await startMedia();
      localPeerNative.acceptCall();
      setCallPhase('inCall');
      setStatusMessage('Call connected');
    } catch (error) {
      setStatusMessage(
        error instanceof Error ? error.message : 'Unable to accept call',
      );
    }
  }, [requestPermissions, startMedia]);

  const rejectIncomingCall = useCallback(() => {
    localPeerNative?.rejectCall();
    cleanupCall();
    setStatusMessage('Call rejected');
  }, [cleanupCall]);

  const endCall = useCallback(() => {
    localPeerNative?.endCall();
    cleanupCall();
    setStatusMessage('Call ended');
  }, [cleanupCall]);

  const renderModePicker = () => (
    <View style={styles.centered}>
      <Text style={styles.title}>Local Peer Video</Text>
      <Text style={styles.subtitle}>
        Direct Android-to-Android video over local Wi-Fi
      </Text>
      <TouchableOpacity style={styles.primaryButton} onPress={startHost}>
        <Text style={styles.buttonText}>Start as Host</Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={styles.secondaryButton}
        onPress={() => {
          setMode('client');
          setStatusMessage('Discover a host or enter its IP');
        }}>
        <Text style={styles.buttonText}>Start as Client</Text>
      </TouchableOpacity>
    </View>
  );

  const renderHost = () => (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>Host Server</Text>
      {hostInfo ? (
        <>
          <Text style={styles.infoText}>Room: {hostInfo.roomId}</Text>
          <Text style={styles.infoText}>IP: {hostInfo.hostIp}</Text>
          <Text style={styles.infoText}>Port: {hostInfo.port}</Text>
          <Text style={styles.statusText}>
            {connected ? 'Client connected' : 'Waiting for client'}
          </Text>
          <TouchableOpacity style={styles.dangerButton} onPress={stopHost}>
            <Text style={styles.buttonText}>Stop Server</Text>
          </TouchableOpacity>
        </>
      ) : (
        <TouchableOpacity style={styles.primaryButton} onPress={startHost}>
          <Text style={styles.buttonText}>Start Server</Text>
        </TouchableOpacity>
      )}
    </View>
  );

  const renderClient = () => (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>Client Connection</Text>
      <TouchableOpacity
        style={styles.secondaryButton}
        onPress={discoverHosts}
        disabled={discovering}>
        <Text style={styles.buttonText}>
          {discovering ? 'Searching...' : 'Discover Hosts'}
        </Text>
      </TouchableOpacity>
      {discoveredHosts.map(host => (
        <TouchableOpacity
          key={`${host.host}:${host.port}`}
          style={styles.hostRow}
          onPress={() => {
            setManualIp(host.host);
            setManualPort(String(host.port));
            setManualRoomId(host.name);
          }}>
          <Text style={styles.hostName}>{host.name}</Text>
          <Text style={styles.hostAddress}>
            {host.host}:{host.port}
          </Text>
        </TouchableOpacity>
      ))}
      <TextInput
        style={styles.input}
        value={manualRoomId}
        onChangeText={setManualRoomId}
        placeholder="Host room ID"
        placeholderTextColor="#94A3B8"
      />
      <TextInput
        style={styles.input}
        value={manualIp}
        onChangeText={setManualIp}
        placeholder="Host IP address"
        placeholderTextColor="#94A3B8"
        keyboardType="numeric"
      />
      <TextInput
        style={styles.input}
        value={manualPort}
        onChangeText={setManualPort}
        placeholder="Port"
        placeholderTextColor="#94A3B8"
        keyboardType="number-pad"
      />
      <TouchableOpacity
        style={styles.primaryButton}
        onPress={() => {
          const port = Number(manualPort) || DEFAULT_PORT;
          if (manualIp.trim() && manualRoomId.trim()) {
            connectHost(manualIp.trim(), port, manualRoomId.trim());
          } else {
            setStatusMessage('Enter a host IP and room ID');
          }
        }}>
        <Text style={styles.buttonText}>Connect</Text>
      </TouchableOpacity>
      {connected && (
        <>
          <Text style={styles.statusText}>Connected to host</Text>
          <TouchableOpacity
            style={styles.primaryButton}
            onPress={startCallAsClient}>
            <Text style={styles.buttonText}>Start Video Call</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryButton}
            onPress={reconnect}>
            <Text style={styles.buttonText}>Reconnect</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.dangerButton}
            onPress={disconnectClient}>
            <Text style={styles.buttonText}>Disconnect</Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  );

  const renderCall = () => (
    <View style={styles.callContainer}>
      {remoteStream ? (
        <RTCView
          streamURL={remoteStream.toURL()}
          style={styles.remoteVideo}
          objectFit="cover"
        />
      ) : (
        <View style={styles.waiting}>
          <Text style={styles.waitingText}>Waiting for remote video...</Text>
        </View>
      )}
      {localStream && (
        <RTCView
          streamURL={localStream.toURL()}
          style={styles.localVideo}
          objectFit="cover"
          mirror={true}
          zOrder={1}
        />
      )}
      <View style={styles.callControls}>
        <TouchableOpacity
          style={styles.controlButton}
          onPress={() => localPeerNative?.switchCamera()}>
          <Text style={styles.controlText}>Switch</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.controlButton}
          onPress={() => localPeerNative?.toggleMicrophone()}>
          <Text style={styles.controlText}>
            {micMuted ? 'Unmute' : 'Mute'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.controlButton}
          onPress={() => localPeerNative?.toggleCamera()}>
          <Text style={styles.controlText}>
            {cameraEnabled ? 'Camera Off' : 'Camera On'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.endButton} onPress={endCall}>
          <Text style={styles.controlText}>End</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="light-content" backgroundColor="#0F172A" />
      <ScrollView contentContainerStyle={styles.container}>
        {mode === null && renderModePicker()}
        {mode === 'host' && renderHost()}
        {mode === 'client' && renderClient()}
        {callPhase === 'requesting' && (
          <View style={styles.callNotice}>
            <Text style={styles.callNoticeText}>
              Waiting for host to accept...
            </Text>
          </View>
        )}
        {callPhase === 'incoming' && (
          <View style={styles.callNotice}>
            <Text style={styles.callNoticeText}>
              Incoming call {incomingRoomId}
            </Text>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={acceptIncomingCall}>
              <Text style={styles.buttonText}>Accept</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.dangerButton}
              onPress={rejectIncomingCall}>
              <Text style={styles.buttonText}>Reject</Text>
            </TouchableOpacity>
          </View>
        )}
        {callPhase === 'inCall' && renderCall()}
        <View style={styles.statusPanel}>
          <Text style={styles.statusLabel}>Status</Text>
          <Text style={styles.statusText}>{statusMessage}</Text>
          <Text style={styles.statusDetail}>Connection: {connectionStatus}</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  container: {
    flexGrow: 1,
    padding: 20,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    color: '#F8FAFC',
    fontSize: 30,
    fontWeight: '700',
    marginBottom: 8,
  },
  subtitle: {
    color: '#CBD5E1',
    fontSize: 16,
    textAlign: 'center',
    marginBottom: 28,
  },
  section: {
    backgroundColor: '#1E293B',
    borderRadius: 16,
    padding: 20,
    marginBottom: 16,
  },
  sectionTitle: {
    color: '#F8FAFC',
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 16,
  },
  infoText: {
    color: '#E2E8F0',
    fontSize: 16,
    marginBottom: 8,
  },
  statusText: {
    color: '#38BDF8',
    fontSize: 16,
    marginVertical: 12,
  },
  statusDetail: {
    color: '#94A3B8',
    fontSize: 13,
  },
  statusLabel: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '600',
  },
  statusPanel: {
    backgroundColor: '#111827',
    borderRadius: 12,
    padding: 16,
    marginTop: 12,
  },
  primaryButton: {
    backgroundColor: '#2563EB',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 24,
    alignItems: 'center',
    marginVertical: 6,
  },
  secondaryButton: {
    backgroundColor: '#475569',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 24,
    alignItems: 'center',
    marginVertical: 6,
  },
  dangerButton: {
    backgroundColor: '#DC2626',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 24,
    alignItems: 'center',
    marginVertical: 6,
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  input: {
    backgroundColor: '#0F172A',
    color: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#475569',
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginVertical: 6,
  },
  hostRow: {
    backgroundColor: '#334155',
    borderRadius: 10,
    padding: 12,
    marginVertical: 5,
  },
  hostName: {
    color: '#F8FAFC',
    fontWeight: '600',
  },
  hostAddress: {
    color: '#CBD5E1',
    marginTop: 4,
  },
  callContainer: {
    height: 560,
    backgroundColor: '#020617',
    borderRadius: 16,
    overflow: 'hidden',
    marginVertical: 12,
  },
  remoteVideo: {
    width: '100%',
    height: '100%',
  },
  localVideo: {
    position: 'absolute',
    top: 16,
    right: 16,
    width: 120,
    height: 170,
    borderRadius: 12,
  },
  waiting: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  waitingText: {
    color: '#CBD5E1',
    fontSize: 16,
  },
  callControls: {
    position: 'absolute',
    bottom: 18,
    left: 12,
    right: 12,
    flexDirection: 'row',
    justifyContent: 'space-around',
  },
  controlButton: {
    backgroundColor: 'rgba(15,23,42,0.85)',
    borderRadius: 22,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  endButton: {
    backgroundColor: '#DC2626',
    borderRadius: 22,
    paddingVertical: 12,
    paddingHorizontal: 18,
  },
  controlText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  callNotice: {
    backgroundColor: '#1E293B',
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
  },
  callNoticeText: {
    color: '#F8FAFC',
    fontSize: 18,
    marginBottom: 12,
  },
});

export default App;
