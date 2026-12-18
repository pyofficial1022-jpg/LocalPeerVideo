/**
 * @format
 */

import 'react-native';
import React from 'react';
import App from '../App';

// Note: import explicitly to use the types shipped with jest.
import {it, jest} from '@jest/globals';

// Note: test renderer must be required after react-native.
import renderer from 'react-test-renderer';

jest.mock('react-native-webrtc', () => ({
  mediaDevices: {
    getUserMedia: () => Promise.resolve({}),
  },
  RTCIceCandidate: class {},
  RTCPeerConnection: class {},
  RTCSessionDescription: class {},
  RTCView: 'RTCView',
}));

jest.mock('react-native', () => ({
  AppState: {
    addEventListener: () => ({remove: () => undefined}),
  },
  NativeEventEmitter: class {},
  NativeModules: {},
  PermissionsAndroid: {
    PERMISSIONS: {
      CAMERA: 'android.permission.CAMERA',
      RECORD_AUDIO: 'android.permission.RECORD_AUDIO',
    },
    RESULTS: {
      GRANTED: 'granted',
    },
  },
  Platform: {
    OS: 'android',
  },
  SafeAreaView: 'SafeAreaView',
  ScrollView: 'ScrollView',
  StatusBar: 'StatusBar',
  StyleSheet: {
    create: (styles: unknown) => styles,
  },
  Text: 'Text',
  TextInput: 'TextInput',
  TouchableOpacity: 'TouchableOpacity',
  View: 'View',
}));

it('renders correctly', () => {
  renderer.create(<App />);
});
