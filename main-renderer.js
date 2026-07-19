// Define a custom Arrow class extending Line for perfect native rendering
fabric.Arrow = fabric.util.createClass(fabric.Line, {
    type: 'arrow',
    initialize: function(points, options) {
        this.callSuper('initialize', points, Object.assign({
            transparentCorners: false,
            objectCaching: false, // Prevents clipping the head
            padding: 10, // Larger hit area so it's easier to select
            cornerStyle: 'circle',
            cornerSize: 10,
            borderColor: '#0078d4',
            cornerColor: '#0078d4'
        }, options));
    },
    _render: function(ctx) {
        this.callSuper('_render', ctx);
        
        ctx.save();
        
        // Inverse scale so the arrow head doesn't stretch when resizing
        const invScaleX = 1 / (this.scaleX || 1);
        const invScaleY = 1 / (this.scaleY || 1);
        
        // Calculate true angle considering the scale
        const xDiff = (this.x2 - this.x1) * this.scaleX;
        const yDiff = (this.y2 - this.y1) * this.scaleY;
        const angle = Math.atan2(yDiff, xDiff);
        
        const p = this.calcLinePoints();
        ctx.translate(p.x2, p.y2);
        
        ctx.scale(invScaleX, invScaleY); // Prevent distortion
        ctx.rotate(angle);
        
        const headLength = 15 + (this.strokeWidth || 1);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-headLength, headLength / 2);
        ctx.lineTo(-headLength, -headLength / 2);
        ctx.closePath();
        
        ctx.fillStyle = this.stroke;
        ctx.fill();
        ctx.restore();
    }
});

class ScreenTakerEditor {
    constructor(canvasId) {
        this.canvas = new fabric.Canvas(canvasId, {
            width: 800,
            height: 600,
            backgroundColor: '#000',
            stopContextMenu: true,
            enableRetinaScaling: true,
            imageSmoothingEnabled: true
        });
        fabric.Object.prototype.noScaleCache = false; // Keep cache for performance but careful with filters
        // Force CPU filtering to prevent WebGL context crashes on multiple huge blur boxes
        fabric.filterBackend = new fabric.Canvas2dFilterBackend();
        fabric.textureSize = 8192;
        
        this.tool = 'select';
        this.color = '#ff0000';
        this.highlightColor = '#ffff00';
        this.brushSize = 4;

        this.fontSize = 24;
        this.fontFamily = 'Arial';
        this.bgImage = null;
        this.lastCrop = null;
        
        // History management
        this.history = [];
        this.redoStack = [];
        this.isProcessingHistory = false;

        this.initKeyboard();
        this.initFabricEvents();
        this.initHistory();
        this.lockAspect = false;
        this.canvas.uniformScaling = this.lockAspect; // Fix for Fabric v4+
    }



    initHistory() {
        // We use manual state saving now to prevent ephemeral objects (like crop handles)
        // or canvas.clear() operations from flooding the history stack.
    }

    initKeyboard() {
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                this.setTool('select');
            }
            if (e.key === 'Delete' || e.key === 'Backspace') {
                const activeObjects = this.canvas.getActiveObjects();
                this.canvas.discardActiveObject();
                activeObjects.forEach(obj => {
                    if (obj !== this.bgImage) {
                        this.canvas.remove(obj);
                    }
                });
                this.saveState();
                this.canvas.requestRenderAll();
            }
            if (e.ctrlKey || e.metaKey) {
                if (e.key === 'z') { e.preventDefault(); this.undo(); }
                if (e.key === 'y') { e.preventDefault(); this.redo(); }
                if (e.key === 's') { e.preventDefault(); handleSave(); }
                if (e.key === 'c') { e.preventDefault(); handleCopy(); }
                if (e.key === 'v') { e.preventDefault(); this.handlePaste(); }
            }
        });
    }

    async handlePaste() {
        try {
            const items = await navigator.clipboard.read();
            for (const item of items) {
                for (const type of item.types) {
                    if (type.startsWith('image/')) {
                        const blob = await item.getType(type);
                        const reader = new FileReader();
                        reader.onload = (e) => {
                            fabric.Image.fromURL(e.target.result, (img) => {
                                img.scaleToWidth(300);
                                this.canvas.add(img);
                                this.canvas.setActiveObject(img);
                                this.canvas.centerObject(img);
                                this.canvas.renderAll();
                            });
                        };
                        reader.readAsDataURL(blob);
                    }
                }
            }
        } catch (err) {
            console.error('Paste failed:', err);
        }
    }

    initFabricEvents() {
        this.canvas.on('mouse:down', (options) => {
            // Fix: Don't create new shape if clicking an existing object (except the background image)
            const target = this.canvas.findTarget(options.e);
            if (target && target !== this.bgImage) return;
            
            if (this.tool === 'select' || this.tool === 'crop' || this.canvas.isDrawingMode) return;
            this.isMouseDown = true;
            const pointer = this.canvas.getPointer(options.e);
            this.startX = pointer.x;
            this.startY = pointer.y;

            if (this.tool === 'rect') {
                this.currentShape = new fabric.Rect({
                    left: this.startX,
                    top: this.startY,
                    width: 0,
                    height: 0,
                    fill: 'transparent',
                    stroke: this.color,
                    strokeWidth: this.brushSize,
                    strokeUniform: true,
                    lockUniScaling: this.lockAspect
                });
                this.canvas.add(this.currentShape);
            } else if (this.tool === 'arrow') {
                this.currentShape = new fabric.Arrow([this.startX, this.startY, this.startX, this.startY], {
                    stroke: this.color,
                    strokeWidth: this.brushSize,
                    strokeUniform: true,
                    selectable: true,
                    strokeLineCap: 'round',
                    lockUniScaling: this.lockAspect
                });
                this.canvas.add(this.currentShape);
            } else if (this.tool === 'circle') {
                this.currentShape = new fabric.Circle({
                    left: this.startX,
                    top: this.startY,
                    radius: 0,
                    fill: 'transparent',
                    stroke: this.color,
                    strokeWidth: this.brushSize,
                    strokeUniform: true,
                    lockUniScaling: this.lockAspect
                });
                this.canvas.add(this.currentShape);
            } else if (this.tool === 'triangle') {
                this.currentShape = new fabric.Triangle({
                    left: this.startX,
                    top: this.startY,
                    width: 0,
                    height: 0,
                    fill: 'transparent',
                    stroke: this.color,
                    strokeWidth: this.brushSize,
                    strokeUniform: true,
                    lockUniScaling: this.lockAspect
                });
                this.canvas.add(this.currentShape);
            } else if (this.tool === 'crop') {
                this.currentShape = new fabric.Rect({
                    left: this.startX,
                    top: this.startY,
                    width: 0,
                    height: 0,
                    fill: 'rgba(0,120,212,0.1)',
                    stroke: '#0078d4',
                    strokeWidth: 1,
                    strokeDashArray: [5, 5]
                });
                this.canvas.add(this.currentShape);
            } else if (this.tool === 'text') {
                this.currentShape = new fabric.Rect({
                    left: this.startX,
                    top: this.startY,
                    width: 0,
                    height: 0,
                    fill: 'rgba(0,120,212,0.05)',
                    stroke: '#0078d4',
                    strokeWidth: 1,
                    strokeDashArray: [3, 3],
                    selectable: false
                });
                this.canvas.add(this.currentShape);
            } else if (this.tool === 'blur') {
                this.currentShape = new fabric.Rect({
                    left: this.startX,
                    top: this.startY,
                    width: 0,
                    height: 0,
                    fill: 'rgba(255,255,255,0.01)', // Almost invisible but catches filters
                    stroke: 'transparent',
                    lockUniScaling: this.lockAspect
                });
                this.canvas.add(this.currentShape);
            }

        });

        this.canvas.on('mouse:move', (options) => {
            if (!this.isMouseDown || this.tool === 'select') return;
            const pointer = this.canvas.getPointer(options.e);
            
            const x = pointer.x;
            const y = pointer.y;

            if (this.tool === 'rect' || this.tool === 'blur' || this.tool === 'triangle' || this.tool === 'crop' || this.tool === 'text') {
                this.currentShape.set({
                    width: Math.abs(x - this.startX),
                    height: Math.abs(y - this.startY),
                    left: Math.min(x, this.startX),
                    top: Math.min(y, this.startY)
                });
            } else if (this.tool === 'circle') {

                this.currentShape.set({
                    radius: Math.max(Math.abs(x - this.startX), Math.abs(y - this.startY)) / 2,
                    left: Math.min(x, this.startX),
                    top: Math.min(y, this.startY)
                });
            } else if (this.tool === 'arrow') {
                this.currentShape.set({ x2: x, y2: y });
            }
            this.canvas.requestRenderAll();
        });

        this.canvas.on('mouse:up', () => {
            let stateChanged = false;
            if (this.tool === 'blur' && this.currentShape) {
                this.applyBlurToRect(this.currentShape);
                stateChanged = true;
                this.setTool('select');
            } else if (this.tool === 'arrow' && this.currentShape) {
                this.currentShape.setCoords();
                this.canvas.setActiveObject(this.currentShape);
                stateChanged = true;
                this.setTool('select');
            } else if (this.tool === 'text' && this.currentShape) {
                const rect = this.currentShape;
                const width = rect.width * rect.scaleX;
                const height = rect.height * rect.scaleY;
                this.canvas.remove(rect);
                
                let text;
                if (width > 10 && height > 10) {
                    const fontSize = Math.max(12, Math.min(height * 0.8, 120));
                    text = new fabric.Textbox('Type here', {
                        left: rect.left,
                        top: rect.top,
                        width: width,
                        fontFamily: this.fontFamily,
                        fontSize: fontSize,
                        fontWeight: this.isBold ? 'bold' : 'normal',
                        fontStyle: this.isItalic ? 'italic' : 'normal',
                        underline: this.isUnderline,
                        fill: this.color
                    });
                } else {
                    text = new fabric.IText('Tap to type', {
                        left: this.startX,
                        top: this.startY,
                        fontFamily: this.fontFamily,
                        fontSize: this.fontSize,
                        fontWeight: this.isBold ? 'bold' : 'normal',
                        fontStyle: this.isItalic ? 'italic' : 'normal',
                        underline: this.isUnderline,
                        fill: this.color
                    });
                }
                this.canvas.add(text);
                this.canvas.setActiveObject(text);
                text.enterEditing();
                text.selectAll();
                this.setTool('select');
                stateChanged = true;
            } else if (this.currentShape) {
                this.currentShape.setCoords();
                this.canvas.setActiveObject(this.currentShape);
                stateChanged = true;
                if (['rect', 'circle', 'triangle'].includes(this.tool)) {
                    this.setTool('select');
                }
            }

            this.isMouseDown = false;
            this.currentShape = null;
            if (stateChanged) this.saveState();
        });

        this.canvas.on('object:moving', (e) => this.updateBlurCrop(e.target));
        this.canvas.on('object:scaling', (e) => this.updateBlurCrop(e.target));
        
        this.canvas.on('object:modified', (e) => {
            if (e.target && e.target.isBlur) {
                this.updateBlurCrop(e.target);
            }
            if (!this.isProcessingHistory) this.saveState();
        });
        
        // Property states
        this.isBold = false;
        this.isItalic = false;
        this.isUnderline = false;
        
        this.history = [];
        this.redoStack = [];
        this.isProcessingHistory = false;
    }

    saveState() {
        if (this.isProcessingHistory) return;
        const state = {
            json: this.canvas.toJSON(['name', 'selectable', 'evented']),
            width: this.canvas.width,
            height: this.canvas.height
        };
        this.history.push(state);
        if (this.history.length > 30) this.history.shift();
        this.redoStack = [];
    }

    enterCropMode() {
        const bg = this.bgImage;
        const w = bg ? bg.width * bg.scaleX : this.canvas.width;
        const h = bg ? bg.height * bg.scaleY : this.canvas.height;
        const l = bg ? bg.left : 0;
        const t = bg ? bg.top : 0;

        const cropRect = new fabric.Rect({
            left: l,
            top: t,
            width: w,
            height: h,
            fill: 'transparent',
            stroke: '#0078d4',
            strokeWidth: 2,
            strokeDashArray: [5, 5],
            cornerColor: '#0078d4',
            cornerSize: 12,
            cornerStyle: 'circle',
            transparentCorners: false,
            selectable: true,
            hasControls: true,
            hasBorders: true,
            lockRotation: true,
            name: 'crop-handle',
            excludeFromExport: true // Do not save this in history
        });
        this.canvas.add(cropRect);
        this.canvas.setActiveObject(cropRect);
        this.canvas.renderAll();
        
        const cropBtn = document.getElementById('tool-crop');
        cropBtn.innerText = 'Confirm';
        cropBtn.style.background = '#0078d4';
        cropBtn.style.color = '#fff';
    }

    async exitCropMode(confirm = false) {
        const cropRect = this.canvas.getObjects().find(obj => obj.name === 'crop-handle');
        if (cropRect) {
            if (confirm) {
                const bg = this.bgImage;
                const bgL = bg ? bg.left : 0;
                const bgT = bg ? bg.top : 0;
                
                const cropData = {
                    x: cropRect.left - bgL,
                    y: cropRect.top - bgT,
                    width: cropRect.width * cropRect.scaleX,
                    height: cropRect.height * cropRect.scaleY
                };

                // Capture all annotation objects (excluding bg and crop handle)
                const annotations = this.canvas.getObjects().filter(obj => 
                    obj !== this.bgImage && 
                    obj.name !== 'crop-handle' && 
                    !obj.excludeFromExport
                );

                // Offset is relative to the top-left of the crop rect
                const offsetX = -cropRect.left;
                const offsetY = -cropRect.top;

                // Mark as processing history to prevent saveState from firing in setImage
                // We'll save state manually after restoring annotations.
                const wasProcessing = this.isProcessingHistory;
                this.isProcessingHistory = true;

                await this.setImage(localStorage.getItem('last-full-screenshot'), cropData);

                // Restore annotations with shift
                annotations.forEach(obj => {
                    obj.set({
                        left: obj.left + offsetX,
                        top: obj.top + offsetY
                    });
                    obj.setCoords();
                    this.canvas.add(obj);
                });

                this.isProcessingHistory = wasProcessing;
                this.canvas.renderAll();
                this.saveState();
            } else {
                this.canvas.remove(cropRect);
            }
        }
        
        const cropBtn = document.getElementById('tool-crop');
        cropBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/></svg>';
        cropBtn.style.background = '';
        cropBtn.style.color = '';
    }

    updateBlurCrop(obj) {
        if (obj && obj.isBlur) {
            const bg = this.bgImage;
            const bgScaleX = bg.scaleX || 1;
            const bgScaleY = bg.scaleY || 1;
            
            // The logical size we want to show on the canvas
            const logicalW = obj.width * obj.scaleX;
            const logicalH = obj.height * obj.scaleY;

            obj.set({
                // Crop from the original image pixels
                cropX: (obj.left - bg.left) / bgScaleX,
                cropY: (obj.top - bg.top) / bgScaleY,
                // The source pixels from the original image
                width: logicalW / bgScaleX,
                height: logicalH / bgScaleY,
                // Match the background's visual scale
                scaleX: bgScaleX,
                scaleY: bgScaleY
            });
            this.canvas.requestRenderAll();
        }
    }

    applyBlurToRect(rect) {
        const left = rect.left;
        const top = rect.top;
        const width = rect.width;
        const height = rect.height;

        if (width < 5 || height < 5) {
            this.canvas.remove(rect);
            return;
        }

        if (!this.blurredBgImage) {
            this.canvas.remove(rect);
            return;
        }

        this.blurredBgImage.clone((cloned) => {
            const bgScaleX = this.bgImage.scaleX || 1;
            const bgScaleY = this.bgImage.scaleY || 1;

            cloned.set({
                left: left,
                top: top,
                width: width / bgScaleX,
                height: height / bgScaleY,
                cropX: (left - this.bgImage.left) / bgScaleX,
                cropY: (top - this.bgImage.top) / bgScaleY,
                selectable: true,
                evented: true,
                scaleX: bgScaleX,
                scaleY: bgScaleY,
                isBlur: true
            });
            
            this.canvas.remove(rect);
            this.canvas.add(cloned);
            this.canvas.setActiveObject(cloned);
            this.canvas.requestRenderAll();
            this.saveState();
        });
    }

    setTool(tool) {
        if (this.tool === 'crop' && tool !== 'crop') {
            this.exitCropMode();
        }
        
        if (tool === 'crop') {
            const cropRect = this.canvas.getObjects().find(obj => obj.name === 'crop-handle');
            if (cropRect) {
                this.exitCropMode(true);
                this.tool = 'select';
            } else {
                this.enterCropMode();
                this.tool = 'crop';
            }
        } else {
            this.tool = tool;
        }
        
        this.canvas.isDrawingMode = (tool === 'pen' || tool === 'highlight');
        if (this.canvas.isDrawingMode) {
            this.canvas.freeDrawingBrush = new fabric.PencilBrush(this.canvas);
            const activeColor = (tool === 'highlight') ? this.highlightColor : this.color;
            this.canvas.freeDrawingBrush.color = (tool === 'highlight') ? `${activeColor}66` : activeColor;
            this.canvas.freeDrawingBrush.width = (tool === 'highlight') ? 20 : this.brushSize;
            
            // Update swatch UI to reflect active tool color
            this.updateSwatchUI(activeColor);
        }
        
        // Update UI
        document.querySelectorAll('.tool-btn').forEach(btn => {
            btn.classList.toggle('active', btn.id === `tool-${tool}`);
        });
    }

    updateSwatchUI(color) {
        document.querySelectorAll('.swatch').forEach(swatch => {
            const isMatch = swatch.dataset.color.toLowerCase() === color.toLowerCase();
            swatch.classList.toggle('active', isMatch);
        });
        const customColor = document.getElementById('custom-color');
        if (customColor) customColor.value = color.length === 7 ? color : '#000000'; // Ensure valid hex
    }


    setImage(imgDataUrl, cropRect = null) {
        return new Promise((resolve) => {
            this.lastCrop = cropRect;
            fabric.Image.fromURL(imgDataUrl, (img) => {
                this.canvas.clear();
                this.canvas.backgroundColor = '#000'; // Restore background after clear
                
                // Calculate independent scales for X and Y for perfect mapping
                const physicalWidth = img.width;
                const physicalHeight = img.height;
                const logicalWidth = this.logicalWidth || window.innerWidth;
                const logicalHeight = this.logicalHeight || window.innerHeight;
                
                const scaleX = physicalWidth / logicalWidth;
                const scaleY = physicalHeight / logicalHeight;
                
                if (cropRect) {
                    const finalWidth = Math.max(100, cropRect.width);
                    const finalHeight = Math.max(100, cropRect.height);

                    this.canvas.setWidth(finalWidth);
                    this.canvas.setHeight(finalHeight);
                    
                    img.set({
                        left: -cropRect.x,
                        top: -cropRect.y,
                        scaleX: 1 / scaleX,
                        scaleY: 1 / scaleY,
                        selectable: false,
                        evented: false
                    });
                } else {
                    // Full screen view
                    const finalWidth = Math.max(100, logicalWidth);
                    const finalHeight = Math.max(100, logicalHeight);
                    this.canvas.setWidth(finalWidth);
                    this.canvas.setHeight(finalHeight);
                    img.set({
                        left: 0,
                        top: 0,
                        scaleX: 1 / scaleX,
                        scaleY: 1 / scaleY,
                        selectable: false,
                        evented: false
                    });
                }
                
                this.bgImage = img;
                this.canvas.add(img);
                this.canvas.sendToBack(img);
                this.canvas.renderAll();
                this.canvas.calcOffset();
                console.log('Editor: Image set. Canvas size:', this.canvas.width, 'x', this.canvas.height);
                
                // Generate pre-blurred background for instant blur tools
                try {
                    const blurCanvas = document.createElement('canvas');
                    blurCanvas.width = img.width;
                    blurCanvas.height = img.height;
                    const ctx = blurCanvas.getContext('2d');
                    ctx.filter = 'blur(15px)';
                    ctx.drawImage(img.getElement(), 0, 0);
                    
                    fabric.Image.fromURL(blurCanvas.toDataURL('image/jpeg', 0.8), (blurredImg) => {
                        this.blurredBgImage = blurredImg;
                        
                        if (!this.isProcessingHistory) {
                            this.saveState();
                        }
                        
                        // Automatically fit to window on load
                        setTimeout(() => {
                            this.fitToWindow();
                            resolve();
                        }, 100);
                    });
                } catch (e) {
                    console.error('Failed to generate blur background:', e);
                    if (!this.isProcessingHistory) {
                        this.saveState();
                    }
                    setTimeout(() => {
                        this.fitToWindow();
                        resolve();
                    }, 100);
                }
            });
        });
    }

    setZoom(level) {
        this.canvas.setZoom(level);
        const newW = this.canvas.width * level;
        const newH = this.canvas.height * level;
        
        // Update container to match zoomed size to prevent scrollbars
        const container = document.getElementById('canvas-container');
        container.style.width = newW + 'px';
        container.style.height = newH + 'px';
        
        document.getElementById('zoom-level').value = Math.round(level * 100) + '%';
        this.canvas.renderAll();
    }

    fitToWindow() {
        const workspace = document.querySelector('.workspace');
        const padding = 40; // Conservative padding
        const availableW = workspace.offsetWidth - padding;
        const availableH = workspace.offsetHeight - padding;
        
        const scale = Math.min(availableW / this.canvas.width, availableH / this.canvas.height);
        this.setZoom(Math.min(1, scale)); 
        const container = document.getElementById('canvas-container');
        container.style.width = (this.canvas.width * this.canvas.getZoom()) + 'px';
        container.style.height = (this.canvas.height * this.canvas.getZoom()) + 'px';
    }

    undo() {
        if (this.history.length <= 1) return; // Need at least 2 states to undo (bg + 1 action)
        this.isProcessingHistory = true;
        const currentState = this.history.pop();
        this.redoStack.push(currentState);
        
        const lastState = this.history[this.history.length - 1];
        const sizeChanged = this.canvas.width !== lastState.width || this.canvas.height !== lastState.height;
        this.canvas.setWidth(lastState.width);
        this.canvas.setHeight(lastState.height);
        
        this.canvas.loadFromJSON(lastState.json, () => {
            this.bgImage = this.canvas.getObjects().find(o => o.type === 'image');
            this.canvas.renderAll();
            this.isProcessingHistory = false;
            if (sizeChanged) this.fitToWindow();
        });
    }

    redo() {
        if (this.redoStack.length === 0) return;
        this.isProcessingHistory = true;
        const nextState = this.redoStack.pop();
        this.history.push(nextState);
        
        this.canvas.setWidth(nextState.width);
        this.canvas.setHeight(nextState.height);
        
        this.canvas.loadFromJSON(nextState.json, () => {
            this.bgImage = this.canvas.getObjects().find(o => o.type === 'image');
            this.canvas.renderAll();
            this.isProcessingHistory = false;
        });
    }

    exportCanvas() {
        // Save current view state
        const zoom = this.canvas.getZoom();
        const vpt = this.canvas.viewportTransform ? [...this.canvas.viewportTransform] : [1, 0, 0, 1, 0, 0];
        
        // Reset to identity to get clean export of the canvas area
        this.canvas.setZoom(1);
        this.canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);
        
        const dataUrl = this.canvas.toDataURL({
            format: 'png',
            multiplier: 2,
            enableRetinaScaling: false,
            withoutBackground: true // Ensure no black padding
        });
        
        // Restore view state
        this.canvas.setViewportTransform(vpt);
        this.canvas.setZoom(zoom);
        this.canvas.renderAll();
        
        return dataUrl;
    }
}


const editor = new ScreenTakerEditor('main-canvas');

// App Integration
window.electronAPI.onBaseScreenshot((data) => {
    localStorage.setItem('last-full-screenshot', data.screenshot);
    editor.logicalWidth = data.logicalBounds.width;
    editor.logicalHeight = data.logicalBounds.height;
});

document.querySelectorAll('.tool-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        if (btn.id.startsWith('settings-') || btn.id === 'btn-settings') return;
        const tool = btn.id.replace('tool-', '');
        editor.setTool(tool);
    });
});

document.getElementById('btn-delete').addEventListener('click', () => {
    const activeObjects = editor.canvas.getActiveObjects();
    editor.canvas.discardActiveObject();
    activeObjects.forEach(obj => {
        if (obj !== editor.bgImage) {
            if (obj.arrowHead) editor.canvas.remove(obj.arrowHead);
            editor.canvas.remove(obj);
        }
    });
    editor.canvas.requestRenderAll();
    editor.saveState();
});

const btnNew = document.getElementById('btn-new');
const delaySelect = document.getElementById('delay-select');
const delayBadge = document.getElementById('delay-badge');


btnNew.addEventListener('click', () => {
    const delay = parseInt(delaySelect.value);

    
    if (delay > 0) {
        let count = delay;
        delayBadge.classList.add('show');
        delayBadge.innerText = count;
        
        const timer = setInterval(() => {
            count--;
            if (count <= 0) {
                clearInterval(timer);
                delayBadge.classList.remove('show');
                window.electronAPI.startSnip();
            } else {
                delayBadge.innerText = count;
            }
        }, 1000);
    } else {
        window.electronAPI.startSnip();
    }
});

document.getElementById('btn-record').addEventListener('click', () => {
    startRecording();
});


document.getElementById('btn-stop-record').addEventListener('click', () => {
    stopRecording();
});

window.electronAPI.onProcessSnip((selection) => {
    const fullImg = localStorage.getItem('last-full-screenshot');
    editor.setImage(fullImg, selection);
});



async function handleSave() {
    const defaultPath = localStorage.getItem('default-save-path');
    const dataUrl = editor.exportCanvas();
    const filename = `screenshot-${Date.now()}.png`;
    const result = await window.electronAPI.saveFile({ dataUrl, filename, defaultPath });
    if (result) showNotification('ScreenTaker', { body: `Saved to: ${result}` });
}

document.getElementById('btn-save').addEventListener('click', handleSave);
async function handleCopy() {
    const dataUrl = editor.exportCanvas();
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const item = new ClipboardItem({ 'image/png': blob });
    await navigator.clipboard.write([item]);
    showNotification('ScreenTaker', { body: 'Copied to clipboard!' });
}

document.getElementById('btn-copy').addEventListener('click', handleCopy);
document.getElementById('btn-undo').addEventListener('click', () => editor.undo());
document.getElementById('btn-redo').addEventListener('click', () => editor.redo());

document.getElementById('btn-clear').addEventListener('click', () => {
    if (confirm('Clear all annotations?')) {
        editor.setImage(localStorage.getItem('last-full-screenshot'), editor.lastCrop);
        // setImage automatically saves state at the end
    }
});


// Change Save Directory
const settingsSaveDirBtn = document.getElementById('settings-save-dir');
if (settingsSaveDirBtn) {
  settingsSaveDirBtn.addEventListener('click', async () => {
    const dir = await window.electronAPI.selectDirectory();
    if (dir) localStorage.setItem('default-save-path', dir);
    // Close dropdown after selection
    const dropdown = document.getElementById('settings-dropdown');
    if (dropdown) dropdown.classList.remove('open');
  });
}

// About ScreenTaker modal
const aboutBtn = document.getElementById('settings-about');
if (aboutBtn) {
  aboutBtn.addEventListener('click', () => {
    document.getElementById('about-modal').classList.remove('hidden');
    const dropdown = document.getElementById('settings-dropdown');
    if (dropdown) dropdown.classList.remove('open');
  });
}

document.getElementById('about-close').addEventListener('click', () => {
    document.getElementById('about-modal').classList.add('hidden');
});

// Theme Toggle Logic
const themeToggleBtn = document.getElementById('settings-toggle-theme');
if (themeToggleBtn) {
    themeToggleBtn.addEventListener('click', () => {
        document.body.classList.toggle('light-theme');
        const isLight = document.body.classList.contains('light-theme');
        localStorage.setItem('theme', isLight ? 'light' : 'dark');
        
        // Close dropdown
        const dropdown = document.getElementById('settings-dropdown');
        if (dropdown) dropdown.classList.remove('open');
    });
}

// Initialize Theme
if (localStorage.getItem('theme') === 'light') {
    document.body.classList.add('light-theme');
}

// Notifications Toggle Logic
const notificationToggleBtn = document.getElementById('settings-toggle-notifications');
let notificationsEnabled = localStorage.getItem('notifications-enabled') !== 'false'; // Default to true

function updateNotificationButton() {
    if (notificationToggleBtn) {
        notificationToggleBtn.innerText = `Notifications: ${notificationsEnabled ? 'On' : 'Off'}`;
    }
}

if (notificationToggleBtn) {
    updateNotificationButton();
    notificationToggleBtn.addEventListener('click', () => {
        notificationsEnabled = !notificationsEnabled;
        localStorage.setItem('notifications-enabled', notificationsEnabled);
        updateNotificationButton();
    });
}

function showNotification(title, options) {
    if (notificationsEnabled) {
        new Notification(title, options);
    }
}


// Close settings dropdown when clicking outside




// Zoom Controls
document.getElementById('btn-zoom-in').addEventListener('click', () => {
    editor.setZoom(editor.canvas.getZoom() * 1.1);
});
document.getElementById('btn-zoom-out').addEventListener('click', () => {
    editor.setZoom(editor.canvas.getZoom() * 0.9);
});
document.getElementById('btn-zoom-fit').addEventListener('click', () => {
    editor.fitToWindow();
});

document.getElementById('zoom-level').addEventListener('change', (e) => {
    let val = e.target.value.replace('%', '');
    let zoom = parseFloat(val) / 100;
    if (!isNaN(zoom) && zoom > 0) {
        editor.setZoom(zoom);
    } else {
        editor.setZoom(editor.canvas.getZoom()); // Reset to current
    }
});

// Property Bar Listeners
document.querySelectorAll('.swatch').forEach(swatch => {
    swatch.addEventListener('click', () => {
        document.querySelectorAll('.swatch').forEach(s => s.classList.remove('active'));
        swatch.classList.add('active');
        const color = swatch.dataset.color;
        
        if (editor.tool === 'highlight') {
            editor.highlightColor = color;
            if (editor.canvas.freeDrawingBrush) {
                editor.canvas.freeDrawingBrush.color = `${color}66`;
            }
        } else {
            editor.color = color;
            if (editor.tool === 'pen' && editor.canvas.freeDrawingBrush) {
                editor.canvas.freeDrawingBrush.color = color;
            }
        }
        
        editor.updateSwatchUI(color);

        if (activeObject) {
            if (activeObject.type === 'i-text') activeObject.set('fill', color);
            else activeObject.set('stroke', color);
            editor.canvas.renderAll();
            editor.saveState();
        }
    });
});


document.getElementById('font-size-input').addEventListener('input', (e) => {
    const size = parseInt(e.target.value);
    if (!isNaN(size)) {
        editor.fontSize = size;
        const activeObject = editor.canvas.getActiveObject();
        if (activeObject && activeObject.type === 'i-text') {
            activeObject.set('fontSize', size);
            editor.canvas.renderAll();
            editor.saveState();
        }
    }
});

// Font Size Dropdown Logic
const commonFontSizes = [8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72, 96, 120, 144];
const fontSizeMenu = document.getElementById('font-size-menu');
const fontSizeBtn = document.getElementById('font-size-dropdown-btn');
const fontSizeInput = document.getElementById('font-size-input');

if (fontSizeMenu && fontSizeBtn && fontSizeInput) {
    commonFontSizes.forEach(size => {
        const option = document.createElement('div');
        option.className = 'font-size-option';
        option.innerText = size;
        option.addEventListener('click', () => {
            fontSizeInput.value = size;
            // Trigger the input event to update the editor/canvas
            fontSizeInput.dispatchEvent(new Event('input'));
            fontSizeMenu.classList.remove('show');
        });
        fontSizeMenu.appendChild(option);
    });

    fontSizeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        fontSizeMenu.classList.toggle('show');
    });

    document.addEventListener('click', () => {
        fontSizeMenu.classList.remove('show');
    });
}


document.getElementById('custom-color').addEventListener('input', (e) => {
    const color = e.target.value;
    
    if (editor.tool === 'highlight') {
        editor.highlightColor = color;
        if (editor.canvas.freeDrawingBrush) {
            editor.canvas.freeDrawingBrush.color = `${color}66`;
        }
    } else {
        editor.color = color;
        if (editor.tool === 'pen' && editor.canvas.freeDrawingBrush) {
            editor.canvas.freeDrawingBrush.color = color;
        }
    }
    
    editor.updateSwatchUI(color);
    
    const activeObject = editor.canvas.getActiveObject();

    if (activeObject) {
        if (activeObject.type === 'i-text') activeObject.set('fill', color);
        else activeObject.set('stroke', color);
        editor.canvas.renderAll();
        editor.saveState();
    }
});

document.getElementById('btn-bold').addEventListener('click', () => {
    editor.isBold = !editor.isBold;
    document.getElementById('btn-bold').classList.toggle('active', editor.isBold);
    const activeObject = editor.canvas.getActiveObject();
    if (activeObject && activeObject.type === 'i-text') {
        activeObject.set('fontWeight', editor.isBold ? 'bold' : 'normal');
        editor.canvas.renderAll();
        editor.saveState();
    }
});

document.getElementById('btn-italic').addEventListener('click', () => {
    editor.isItalic = !editor.isItalic;
    document.getElementById('btn-italic').classList.toggle('active', editor.isItalic);
    const activeObject = editor.canvas.getActiveObject();
    if (activeObject && activeObject.type === 'i-text') {
        activeObject.set('fontStyle', editor.isItalic ? 'italic' : 'normal');
        editor.canvas.renderAll();
        editor.saveState();
    }
});

document.getElementById('btn-underline').addEventListener('click', () => {
    editor.isUnderline = !editor.isUnderline;
    document.getElementById('btn-underline').classList.toggle('active', editor.isUnderline);
    const activeObject = editor.canvas.getActiveObject();
    if (activeObject && activeObject.type === 'i-text') {
        activeObject.set('underline', editor.isUnderline);
        editor.canvas.renderAll();
        editor.saveState();
    }
});

document.getElementById('btn-lock-aspect').addEventListener('click', () => {
    editor.lockAspect = !editor.lockAspect;
    document.getElementById('btn-lock-aspect').classList.toggle('active', editor.lockAspect);
    
    // In Fabric v4+, uniformScaling controls corner aspect ratio
    editor.canvas.uniformScaling = editor.lockAspect;
    
    // Update active objects for good measure
    const activeObjects = editor.canvas.getActiveObjects();
    activeObjects.forEach(obj => {
        obj.set('lockUniScaling', editor.lockAspect);
    });
    editor.canvas.requestRenderAll();
});





document.getElementById('font-family-select').addEventListener('change', (e) => {
    const family = e.target.value;
    editor.fontFamily = family;
    const activeObject = editor.canvas.getActiveObject();
    if (activeObject && activeObject.type === 'i-text') {
        activeObject.set('fontFamily', family);
        editor.canvas.renderAll();
        editor.saveState();
    }
});

// Mouse Wheel Zoom (Ctrl + Wheel for pinch-to-zoom)
editor.canvas.on('mouse:wheel', function(opt) {
    if (!opt.e.ctrlKey) return; // Only zoom if Ctrl is held (standard for pinch)
    
    var delta = opt.e.deltaY;
    var zoom = editor.canvas.getZoom();
    zoom *= 0.999 ** delta;
    if (zoom > 20) zoom = 20;
    if (zoom < 0.01) zoom = 0.01;
    editor.setZoom(zoom);
    opt.e.preventDefault();
    opt.e.stopPropagation();
});

// Recording Globals
let mediaRecorder;
let recordedChunks = [];
let recordingStartTime;
let recordingTimerInterval;
let recordingStream;


async function startRecording() {
    console.log('Starting full screen recording');
    
    try {
        const sources = await window.electronAPI.getSources();
        const source = sources[0]; 
        
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
                mandatory: {
                    chromeMediaSource: 'desktop',
                    chromeMediaSourceId: source.id,
                    minWidth: 1280,
                    maxWidth: 4000,
                    minHeight: 720,
                    maxHeight: 4000
                }
            }
        });
        
        recordingStream = stream;
        
        mediaRecorder = new MediaRecorder(stream, { mimeType: 'video/webm' });

        
        recordedChunks = [];
        mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) recordedChunks.push(e.data);
        };
        
        mediaRecorder.onstop = async () => {
            const blob = new Blob(recordedChunks, { type: 'video/webm' });
            const buffer = await blob.arrayBuffer();
            const savedPath = await window.electronAPI.saveVideo(buffer);
            if (savedPath) {
                showNotification('ScreenTaker', { body: `Video saved to: ${savedPath}` });
            }
            
            // Clean up
            recordingStream.getTracks().forEach(track => track.stop());
            recordingStream = null;
        };
        
        mediaRecorder.start();
        
        // UI Updates
        document.getElementById('recording-status').classList.remove('hidden');
        document.getElementById('recording-timer').innerText = '00:00';
        recordingStartTime = Date.now();
        recordingTimerInterval = setInterval(() => {
            const elapsed = Date.now() - recordingStartTime;
            const mins = Math.floor(elapsed / 60000).toString().padStart(2, '0');
            const secs = Math.floor((elapsed % 60000) / 1000).toString().padStart(2, '0');
            document.getElementById('recording-timer').innerText = `${mins}:${secs}`;
        }, 1000);
        
    } catch (err) {
        console.error('Failed to start recording:', err);
        alert('Could not start screen recording. Make sure you have granted screen capture permissions.');
    }
}

function stopRecording() {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        mediaRecorder.stop();
    }
    clearInterval(recordingTimerInterval);
    document.getElementById('recording-status').classList.add('hidden');
}

