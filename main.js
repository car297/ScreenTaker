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
    show: false, // Don't show until ready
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
  
  overlayWindow.once('ready-to-show', () => {
    overlayWindow.show();
    overlayWindow.focus();
  });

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
  console.log('--- Start Snip Initiated ---');
  console.time('total-start-snip');
  
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    console.log('Destroying existing overlay...');
    overlayWindow.destroy();
    overlayWindow = null;
  }
  
  // Hide main window first
  console.log('Hiding main window...');
  mainWindow.hide();
  
  // Wait for window to disappear from OS compositor
  console.time('hide-window-delay');
  await new Promise(resolve => setTimeout(resolve, 300));
  console.timeEnd('hide-window-delay');
  
  // Capture screens
  const primaryDisplay = screen.getPrimaryDisplay();
  const scaleFactor = primaryDisplay.scaleFactor || 1;
  const screenWidth = Math.floor(primaryDisplay.bounds.width * scaleFactor);
  const screenHeight = Math.floor(primaryDisplay.bounds.height * scaleFactor);
  
  console.log(`Capturing screen: ${screenWidth}x${screenHeight} @ ${scaleFactor}x`);
  console.time('desktop-capturer-get-sources');
  const sources = await desktopCapturer.getSources({ 
    types: ['screen'], 
    thumbnailSize: {
      width: screenWidth,
      height: screenHeight
    },
    fetchWindowIcons: false
  });
  console.timeEnd('desktop-capturer-get-sources');
  
  // Find the source that matches the primary display
  console.time('process-thumbnail');
  const primarySource = sources.find(s => 
    s.display_id === primaryDisplay.id.toString() || 
    s.id.includes(primaryDisplay.id.toString())
  ) || sources[0];

  const screenshot = primarySource.thumbnail.toDataURL();
  console.timeEnd('process-thumbnail');
  
  // Tell renderer we have the base screenshot and display info
  mainWindow.webContents.send('base-screenshot', {
    screenshot,
    logicalBounds: primaryDisplay.bounds
  });
  
  console.log('Creating overlay window...');
  createOverlayWindow();
  console.timeEnd('total-start-snip');
});

ipcMain.on('snip-complete', (event, selection) => {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.destroy();
    overlayWindow = null;
  }
  mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('process-snip', selection);
});

ipcMain.on('close-overlay', () => {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.destroy();
    overlayWindow = null;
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

ipcMain.handle('save-video', async (event, buffer) => {
  const { dialog } = require('electron');
  const path = require('path');
  const fs = require('fs');

  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: `recording-${Date.now()}.webm`,
    filters: [{ name: 'Videos', extensions: ['webm'] }]
  });

  if (result.filePath) {
    fs.writeFileSync(result.filePath, Buffer.from(buffer));
    return result.filePath;
  }
  return null;
});

