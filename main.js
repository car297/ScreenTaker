const { app, BrowserWindow, ipcMain, desktopCapturer, screen, dialog } = require('electron');
const path = require('path');

let mainWindow;
let overlayWindow;

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1000,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#1a1a1a',
      symbolColor: '#ffffff',
    },
    backgroundColor: '#252525',
  });

  // Always load the local file for stability
  mainWindow.loadFile('index.html');
  
  // backgroundColor matches the new dark theme
  mainWindow.setBackgroundColor('#252525');
  
  // mainWindow.webContents.openDevTools();
}

function createOverlayWindow() {
  const { x, y, width, height } = screen.getPrimaryDisplay().bounds;

  overlayWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    enableLargerThanScreen: true,
    hasShadow: false,
    movable: false,
    resizable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Force kiosk/fullscreen to ensure no borders and full coverage
  overlayWindow.setKiosk(true);
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');

  overlayWindow.loadFile('overlay.html');
  
  overlayWindow.on('closed', () => {
    overlayWindow = null;
  });
}

app.whenReady().then(() => {
  createMainWindow();

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});

// IPC Handlers
ipcMain.handle('get-sources', async () => {
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: screen.getPrimaryDisplay().bounds });
  return sources.map(source => ({
    id: source.id,
    name: source.name,
    thumbnail: source.thumbnail.toDataURL(),
  }));
});

ipcMain.on('start-snip', async () => {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.close();
  }
  
  // Hide main window first
  mainWindow.hide();
  
  // Wait for window to disappear from OS compositor
  await new Promise(resolve => setTimeout(resolve, 300));
  
  // Capture screens
  const primaryDisplay = screen.getPrimaryDisplay();
  
  const sources = await desktopCapturer.getSources({ 
    types: ['screen'], 
    thumbnailSize: {
      width: 5000, // Massive size to ensure no downscaling
      height: 5000
    }
  });
  
  // Find the source that matches the primary display
  // Some versions of Electron use different ID formats
  const primarySource = sources.find(s => 
    s.display_id === primaryDisplay.id.toString() || 
    s.id.includes(primaryDisplay.id.toString())
  ) || sources[0];

  const screenshot = primarySource.thumbnail.toDataURL();
  
  // Tell renderer we have the base screenshot and display info
  mainWindow.webContents.send('base-screenshot', {
    screenshot,
    logicalBounds: primaryDisplay.bounds
  });
  
  createOverlayWindow();
});

ipcMain.on('snip-complete', (event, selection) => {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.close();
  }
  mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('process-snip', selection);
});

ipcMain.on('close-overlay', () => {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.close();
  }
  mainWindow.show();
  mainWindow.focus();
});

ipcMain.handle('select-directory', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory']
  });
  return result.filePaths[0];
});

ipcMain.handle('save-file', async (event, { dataUrl, filename, defaultPath }) => {
  const base64Data = dataUrl.replace(/^data:image\/png;base64,/, "");
  
  let savePath = defaultPath ? path.join(defaultPath, filename) : null;
  
  if (!savePath) {
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: filename,
      filters: [{ name: 'Images', extensions: ['png'] }]
    });
    savePath = result.filePath;
  }

  if (savePath) {
    require('fs').writeFileSync(savePath, base64Data, 'base64');
    return savePath;
  }
  return null;
});
