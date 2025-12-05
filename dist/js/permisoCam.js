import { Camera } from '@capacitor/camera';

(async () => {
    await Camera.requestPermissions();
})();
