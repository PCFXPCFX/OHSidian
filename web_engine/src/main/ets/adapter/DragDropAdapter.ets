// Copyright (c) 2024 Huawei Device Co., Ltd. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import { inject, injectable } from 'inversify';
import dragController from "@ohos.arkui.dragController"
import { deviceInfo } from '@kit.BasicServicesKit';
import image from '@ohos.multimedia.image';
import UDC from '@ohos.data.unifiedDataChannel';
import { AbilityManager } from '../common/AbilityManager';
import { ContextAdapter } from './ContextAdapter';
import { BaseAdapter } from '../common/BaseAdapter';
import LogUtil from '../utils/LogUtil';
import LogMethod from '../common/LogDecorator';
import { OhosDragParamToJs, OhosDropData } from '../interface/CommonInterface';
import lazy { DragParamManager } from '../common/DragParamManager';
import { SystemFloatingWindowManager } from '../common/SystemFloatingWindowManager';

const TAG: string = 'OhosDrag';

@injectable()
export class DragDropAdapter extends BaseAdapter {
  private pixmap: image.PixelMap | undefined = undefined

  private abilityManager: AbilityManager;
  private ctxAdapter: ContextAdapter;
  private systemFloatingWindowManager: SystemFloatingWindowManager;
  private dragSourceWindowId: string = "";
  private dragParamManager: DragParamManager;

  constructor(
    @inject(DragParamManager) manager: DragParamManager,
    @inject(AbilityManager) abilityManager: AbilityManager,
    @inject(SystemFloatingWindowManager) systemFloatingWindowManager: SystemFloatingWindowManager,
    @inject(ContextAdapter) ctxAdapter: ContextAdapter,
  ) {
    super();
    this.dragParamManager = manager;
    this.abilityManager = abilityManager;
    this.systemFloatingWindowManager = systemFloatingWindowManager;
    this.ctxAdapter = ctxAdapter;
  }

  @LogMethod
  async startDrag(dragParams: OhosDragParamToJs, callback: (result: boolean) => void) {
    this.dragSourceWindowId = dragParams.window_id;
    if (dragParams.pixelmap_touch_x > dragParams.pixelmap_width
      || dragParams.pixelmap_touch_y > dragParams.pixelmap_height) {
      LogUtil.error(TAG, `startDrag fail: touch point param is invalid,
                    touchX:${dragParams.pixelmap_touch_x},
                    touchY:${dragParams.pixelmap_touch_y},
                    width:${dragParams.pixelmap_width},
                    height:${dragParams.pixelmap_height}`);
      callback(false);
      return;
    }
    let touchX: Dimension =
      ((dragParams.pixelmap_touch_x / dragParams.pixelmap_width) * 100 + '%') as Dimension;
    let touchY: Dimension =
      ((dragParams.pixelmap_touch_y / dragParams.pixelmap_height) * 100 + '%') as Dimension;
    let unifiedData: UDC.UnifiedData | undefined;
    if (deviceInfo.sdkApiVersion >= 15) {
      unifiedData = this.dragParamManager.handleDragDataForEntries(dragParams);
    } else {
      unifiedData = this.dragParamManager.handleDragRecords(dragParams);
    }
    let dragInfo: dragController.DragInfo = {
      pointerId: 0,
      data: unifiedData,
      extraParams: '',
      previewOptions: {numberBadge: false, mode: DragPreviewMode.DISABLE_SCALE},
      touchPoint: {
        x: touchX,
        y: touchY
      }
    }

    let opts: image.InitializationOptions = {
      editable: false,
      pixelFormat: image.PixelMapFormat.BGRA_8888,
      size: {
        height: dragParams.pixelmap_height,
        width: dragParams.pixelmap_width
      }
    }
    try {
      this.pixmap = await image.createPixelMap(dragParams.pixelmap_buffer, opts);
    } catch (error) {
      LogUtil.error(TAG, `pixelmap create fail :${JSON.stringify(error)}`);
      callback(false);
      return;
    }
    let dragItemInfo: DragItemInfo = {
      pixelMap: this.pixmap,
      builder: ()=>{},
      extraInfo: "ohosDrag"
    }
    this.executeDragAction(dragItemInfo, dragInfo, callback);
  }

  private executeDragAction(dragItemInfo: DragItemInfo, dragInfo: dragController.DragInfo,
                            callback: (result: boolean) => void) {
    let uiContext = this.dragParamManager.getUiContext(this.dragSourceWindowId);
    if (!uiContext) {
      this.clearDragParam();
      LogUtil.error(TAG, `executeDrag fail : uiContext not exist`);
      callback(false);
      return;
    }
    try {
      let customBuilders = new Array<CustomBuilder | DragItemInfo>();
      customBuilders.push(dragItemInfo);
      let dragAction = uiContext.getDragController().createDragAction(customBuilders, dragInfo);
      if (!dragAction) {
        this.clearDragParam();
        LogUtil.error(TAG, `dragAction create fail`);
        callback(false);
        return;
      }
      dragAction.on('statusChange', this.dragActionStatusListener(dragAction));
      dragAction.startDrag().then(() => {
        callback(true);
      }).catch((err: Error) => {
        this.clearDragParam();
        LogUtil.error(TAG, `dragAction startDrag fail :${JSON.stringify(err)}`);
        callback(false);
      })
    } catch(err) {
      this.clearDragParam();
      LogUtil.error(TAG, `dragAction fail :${JSON.stringify(err)}`);
      callback(false);
    }
  }

  dragEnterData(xComponentId: string, summary: Summary) {
    let dropData = this.dragParamManager.handleDropDataForEnter(summary);
    this.nativeContext.OnDragEnterCB(xComponentId, dropData, dropData.fileUris);
  }

  dragMove(id: string, windowX: number, windowY: number): void {
    let windowClass = this.abilityManager.getProxy(id)?.getWindow();
    if (!windowClass) {
      windowClass = this.systemFloatingWindowManager.getWindow(id);
    }
    try {
      const mainWindowProp = windowClass?.getWindowProperties();
      let xComBorder: number = mainWindowProp?.drawableRect.left || 0;
      let xComTop: number = mainWindowProp?.drawableRect.top || 0;
      windowX -= xComBorder;
      windowY -= xComTop;
      this.nativeContext.OnDragMoveCB(id, windowX, windowY);
    } catch (err) {
      LogUtil.error(TAG, 'Failed to obtain window properties:' + JSON.stringify(err));
    }
  }

  dragLeave(xComponentId: string) {
    this.nativeContext.OnDragLeaveCB(xComponentId);
  }

  dropData(xComponentId: string, dragData: UnifiedData) {
    let dropData = this.dragParamManager.handleDropDataForDrop(dragData);
    this.nativeContext.OnDropCB(xComponentId, dropData, dropData.fileUris);
  }

  private dragActionStatusListener(dragAction: dragController.DragAction) {
    return (dragAndDropInfo: dragController.DragAndDropInfo) => {
      if (dragAndDropInfo.status === dragController.DragStatus.ENDED) {
        if (dragAction) {
          dragAction.off('statusChange');
        }
        LogUtil.info(TAG, 'drag action listener, drag ended.');
        this.nativeContext.OnDragEndCB(this.dragSourceWindowId);
        this.clearDragParam();
      }
    };
  }

  private clearDragParam() {
    if (this.pixmap) {
      this.pixmap.release().catch((err: Error) => {
        LogUtil.error(TAG, `pixmap release failed:${JSON.stringify(err)}`);
      })
    }
    this.dragSourceWindowId = "";
    this.dragParamManager.clearParam();
  }

  // OHSidian (main 2.3.0 parity): feed SENDER-supplied content (system share /
  // open-with) into the engine as a synthetic drag-drop aimed at the center of
  // the active window. The engine only materializes a drop for a window with an
  // ACTIVE drag session, so the enter -> move -> drop sequence is replayed.
  async ingestExternalContent(xComponentId: string, fileUris: Array<string>,
    text: string, html: string): Promise<void> {
    let target: string = (xComponentId !== undefined && xComponentId.length > 0)
      ? xComponentId : this.ctxAdapter.getActiveWindow();
    if (target.length === 0) {
      LogUtil.error(TAG, 'ingestExternalContent: no target window');
      return;
    }
    const dropData: OhosDropData = {
      text: text !== undefined ? text : "",
      url: "",
      urlTitle: "",
      html: html !== undefined ? html : "",
      fileUris: fileUris !== undefined ? fileUris : [],
      bookmarkBuffer: new ArrayBuffer(0),
      webCustomBuffer: new ArrayBuffer(0)
    };
    LogUtil.info(TAG, 'ingestExternalContent into ' + target +
      ', files=' + dropData.fileUris.length);
    try {
      this.nativeContext.OnDragEnterCB(target, dropData, dropData.fileUris);
      const center: Array<number> | undefined = this.ohsidianDrawableCenter(target);
      if (center !== undefined) {
        await this.ohsidianDelay(80);
        this.nativeContext.OnDragMoveCB(target, center[0], center[1]);
      }
      await this.ohsidianDelay(120);
      this.nativeContext.OnDropCB(target, dropData, dropData.fileUris);
    } catch (ingestException) {
      LogUtil.error(TAG, 'ingestExternalContent failed: ' + JSON.stringify(ingestException));
    }
  }

  private ohsidianDelay(ms: number): Promise<void> {
    return new Promise<void>((resolve: () => void) => {
      setTimeout(resolve, ms);
    });
  }

  private ohsidianDrawableCenter(id: string): Array<number> | undefined {
    try {
      const windowClass = this.abilityManager.getProxy(id)?.getWindow()
        ?? this.systemFloatingWindowManager.getWindow(id);
      const prop = windowClass?.getWindowProperties();
      const drawable = prop?.drawableRect;
      if (drawable !== undefined && drawable.width > 0 && drawable.height > 0) {
        return [Math.floor(drawable.width / 2), Math.floor(drawable.height / 2)];
      }
      const rect = prop?.windowRect;
      if (rect !== undefined && rect.width > 0 && rect.height > 0) {
        return [Math.floor(rect.width / 2), Math.floor(rect.height / 2)];
      }
    } catch (centerException) {
    }
    return undefined;
  }
}
