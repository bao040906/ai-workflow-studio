import {
  canonicalizeFlowMediaUrl,
  isFlowAsbUrl,
  usableFlowAssetName,
  type FlowWireImage,
} from './mediaTransport';

const text = (e: Element) =>
  (e.querySelector('.toggle-text')?.textContent || e.getAttribute('aria-label') || e.textContent || '')
    .trim()
    .replace(/\s+/g, ' ');
const visible = (e: Element) =>
  !(e as HTMLElement).hidden && (e as HTMLElement).getAttribute('aria-hidden') !== 'true';

export class FlowV2Driver {
  static lastConfigurationWarnings: string[] = [];
  // A Flow chip can be reused while its <img> is changed during project
  // navigation. Remember both the identity and the exact source that was
  // verified; identity alone must never certify a different thumbnail.
  private static verifiedReferenceInputs = new WeakMap<HTMLImageElement, { identity: string; source: string }>();
  // Flow can recreate chip <img> elements while preserving the same attached
  // ASB media. Preserve a successful source-to-request verification across
  // that rerender so the final pre-submit check can recognize the same image.
  private static verifiedReferenceSources = new Map<string, string>();
  static composer() {
    const e = document.querySelector<HTMLElement>('flow-base-prompt-box');
    if (!e) throw Error('FLOW_COMPOSER_NOT_FOUND');
    return e;
  }

  static editor() {
    return this.composer().querySelector<HTMLElement>('[contenteditable=true][role=textbox]');
  }

  static buttons(root: ParentNode = document) {
    return Array.from(root.querySelectorAll<HTMLButtonElement>('button')).filter(visible);
  }

  static button(names: string[], root: ParentNode = document) {
    const b = this.buttons(root).find((e) => names.some((n) => text(e).toLowerCase() === n.toLowerCase()));
    if (!b) throw Error('FLOW_CONTROL_NOT_FOUND: ' + names.join('/'));
    return b;
  }

  static async wait<T>(read: () => T | undefined | null | false, description: string, ms = 15000): Promise<T> {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const v = read();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error('FLOW_TIMEOUT: ' + description);
  }

  static pause(ms = 700) { return new Promise<void>(resolve => setTimeout(resolve, ms)); }

  /** Require the same live DOM result across a quiet interval on slower PCs. */
  static async waitStable<T>(read: () => T | undefined | null | false, description: string, ms = 45000): Promise<T> {
    let previous: T | undefined, since = 0;
    return this.wait(() => {
      const value = read();
      if (!value) { previous = undefined; since = 0; return false; }
      if (value !== previous) { previous = value; since = Date.now(); return false; }
      return Date.now() - since >= 900 && value;
    }, description, ms);
  }

  static selected(e: Element) {
    return e.getAttribute('aria-checked') === 'true' || e.getAttribute('aria-selected') === 'true' ||
      e.getAttribute('aria-pressed') === 'true' || e.getAttribute('data-state') === 'checked';
  }

  /** Read the currently displayed Flow duration without depending on its DOM nesting. */
  static hasDurationReadback(seconds: number): boolean {
    if (!Number.isFinite(seconds) || seconds <= 0) return false;
    const pageText = (document.body?.innerText || document.body?.textContent || '')
      .replace(/\s+/g, ' ')
      .trim();
    return new RegExp(`(?:^|\\s)(?:Độ dài|Length)\\s+${seconds}\\s+(?:giây|seconds)(?=\\s|$)`, 'i')
      .test(pageText);
  }

  static async radio(names: string[]) {
    const find = () => this.buttons().find((e) => e.getAttribute('role') === 'radio' && names.includes(text(e)));
    const b = await this.wait(find, names.join('/'));
    if (!this.selected(b)) b.click();
    await this.wait(() => find() && this.selected(find()!), 'readback ' + names.join('/'));
  }

  /** Flow has changed the aspect-ratio control from radios to a dropdown in some UI versions. */
  static async ratio(name: string) {
    const label = (e: Element) => [e.getAttribute('aria-label'), e.getAttribute('title'), text(e)]
      .filter(Boolean).join(' ')
      .trim().replace(/\s+/g, ' ');
    const hasRatio = (e: Element) => new RegExp(`(^|[^0-9:])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^0-9:])`)
      .test(label(e));
    const isRatioTrigger = (e: Element) => /aspect.?ratio|tỷ lệ khung hình|aspect ratio/i
      .test(`${e.getAttribute('aria-label') || ''} ${e.className?.toString() || ''}`);
    const controls = () => Array.from(document.querySelectorAll<HTMLElement>(
      'button,[role="radio"],[role="option"],[role="menuitem"]'
    )).filter(visible);
    const choice = () => controls().find(e => hasRatio(e) &&
      ['radio', 'option', 'menuitem'].includes(e.getAttribute('role') || ''));

    let option = choice();
    if (!option) {
      const trigger = controls().find(e => e instanceof HTMLButtonElement &&
        (isRatioTrigger(e) || e.hasAttribute('aria-haspopup') || e.hasAttribute('aria-expanded')) &&
        (isRatioTrigger(e) || hasRatio(e)));
      if (trigger) {
        // New Flow UI exposes the selected value on the trigger's accessible name
        // (for example, "Tỷ lệ khung hình: 9:16") instead of a radio/option.
        // Treat that exact readback as already configured; do not reopen the menu.
        if (isRatioTrigger(trigger) && hasRatio(trigger)) return;
        if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
        option = await this.wait(choice, `aspect ratio option ${name}`);
      }
    }
    if (option) {
      if (!this.selected(option)) option.click();
      await this.wait(() => {
        const current = choice();
        return current && this.selected(current) ? current : undefined;
      }, `aspect ratio readback ${name}`);
      return;
    }
    throw Error(`FLOW_RATIO_CONTROL_NOT_FOUND: Flow did not expose ${name} as a selectable or readable value`);
  }

  static async configure(request: any) {
    this.lastConfigurationWarnings = [];
    if (request.mediaType === 'Video' && typeof request.options?.nodeId === 'string' && request.options.nodeId.startsWith('a1_')) {
      console.info('[A1 Flow model trace] driver', JSON.stringify({
        mediaType: request.mediaType,
        model: typeof request.model === 'string' ? request.model : null,
      }));
    }
    // Flow may replace its composer/button subtree after a setting is applied.
    // Keep no trigger reference across those rerenders.
    const openTrigger = this.button(['Điều kiện kích hoạt cài đặt', 'Settings trigger'], this.composer());
    // Flow can preserve an already-open settings panel between runs. Treat this
    // as an "ensure open" operation rather than blindly toggling its state.
    if (!this.settingsPanelOpen()) openTrigger.click();
    await this.radio(request.mediaType === 'Video' ? ['Video'] : ['Hình ảnh', 'Image']);
    // Switching media can rerender and close settings. Reopen before model/ratio controls.
    if (!this.settingsPanelOpen()) this.button(['Điều kiện kích hoạt cài đặt', 'Settings trigger'], this.composer()).click();
    await this.wait(() => this.settingsPanelOpen(), 'settings after media switch');
    if (request.mediaType === 'Video') {
      await this.radio(request.frames ? ['Khung hình', 'Frames'] : ['Thành phần', 'Ingredients']);
    }
    if (request.ratio) await this.ratio(request.ratio);
    await this.radio(['x1']);
    if (request.model && !['current', 'current-image', 'current-video'].includes(request.model)) {
      const models: Record<string, string> = {
        'nano-banana-2.1': 'Nano Banana 2.1',
        'nano-banana-pro': 'Nano Banana Pro',
        'nano-banana-2-lite': 'Nano Banana 2 Lite',
      };
      const name = models[request.model];
      if (!name || request.mediaType === 'Video') throw Error('CAPABILITY_UNAVAILABLE: unsupported Flow model');
      const modelButton = this.button(['Chọn nhóm mô hình', 'Select model family']);
      modelButton.click();
      const item = await this.wait(
        () =>
          this.buttons().find(
            (b) => b.getAttribute('role') === 'menuitem' && text(b).replace('🍌', '').trim() === name
          ),
        'model ' + name
      );
      item.click();
      await this.wait(
        () =>
          text(this.button(['Chọn nhóm mô hình', 'Select model family'])).includes(name) ||
          this.composer().textContent?.includes(name),
        'model readback ' + name
      );
    }
    if (request.options?.thinkingLevel && request.options.thinkingLevel !== 'current') {
      const levels: Record<string, string[]> = {
        Low: ['Thấp', 'Low'],
        Medium: ['Trung bình', 'Medium'],
        High: ['Cao', 'High'],
      };
      const level = levels[request.options.thinkingLevel];
      if (!level || request.mediaType === 'Video') throw Error('CAPABILITY_UNAVAILABLE: invalid image thinking level');
      const levelRadio = this.buttons().find(
        (e) => e.getAttribute('role') === 'radio' && level.some((name) => text(e).toLowerCase() === name.toLowerCase())
      );
      if (levelRadio) {
        await this.radio(level);
      } else {
        // Flow currently gates Thinking level behind paid plans in some accounts.
        // Treat this optional setting as unavailable and keep Flow's current default
        // instead of waiting for a radio that the page does not render.
        const pageText = (document.body?.innerText || document.body?.textContent || '').replace(/\s+/g, ' ');
        const gated = /Cấp độ tư duy.{0,100}(Có trong các gói có tính phí|available on paid plans)/i.test(pageText);
        const warning = `FLOW_THINKING_LEVEL_UNAVAILABLE: requested ${request.options.thinkingLevel}; ${gated ? 'Flow gates this control on the current account' : 'Flow did not render a selectable control'}. Kept Flow current/default setting.`;
        this.lastConfigurationWarnings.push(warning);
        console.warn('[AI Workflow Studio] Optional Flow setting unavailable', JSON.stringify({ setting: 'thinkingLevel', requested: request.options.thinkingLevel, gated }));
      }
    }
    if (request.duration && !['default', 'current'].includes(request.duration)) {
      const wanted = parseInt(request.duration, 10);
      if (!this.hasDurationReadback(wanted)) {
        throw Error('CAPABILITY_UNAVAILABLE: select duration in Flow or use Current');
      }
    }
    const closeTrigger = this.button(['Điều kiện kích hoạt cài đặt', 'Settings trigger'], this.composer());
    // Selecting a setting can close the panel as a side effect on some Flow
    // builds. Do not click the toggle again in that case: it would reopen the
    // panel and then make the workflow time out while waiting for it to close.
    if (this.settingsPanelOpen()) closeTrigger.click();
    await this.wait(() => !this.settingsPanelOpen(), 'settings close');
    return { model: 'current', ratio: request.ratio, quantity: 1, warnings: [...this.lastConfigurationWarnings] };
  }

  static settingsPanelOpen(): boolean {
    const settingsTrigger = Array.from(
      document.querySelectorAll<HTMLButtonElement>('flow-base-prompt-box button')
    ).find((button) => ['điều kiện kích hoạt cài đặt', 'settings trigger'].includes(text(button).toLowerCase()));
    const expanded = settingsTrigger?.getAttribute('aria-expanded');
    if (expanded === 'true') return true;
    if (expanded === 'false') return false;

    const panelIsVisible = Array.from(document.querySelectorAll<HTMLElement>('flow-prompt-box-settings')).some((panel) => {
      const style = window.getComputedStyle(panel);
      const rect = panel.getBoundingClientRect();
      return !panel.hidden && panel.getAttribute('aria-hidden') !== 'true' &&
        style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    });
    if (panelIsVisible) return true;

    // Older and mocked Flow layouts expose the settings popover only through
    // its radio controls. Require both the media selector and quantity control
    // so unrelated radios elsewhere on the page do not look like an open panel.
    const radios = Array.from(document.querySelectorAll<HTMLElement>('[role="radio"]')).map((radio) => text(radio).toLowerCase());
    const hasMediaSetting = radios.some((label) => ['image', 'hình ảnh', 'video'].includes(label));
    const hasQuantitySetting = radios.some((label) => /^x1$/.test(label));
    return hasMediaSetting && hasQuantitySetting;
  }

  static images(root: ParentNode = this.composer()) {
    return Array.from(root.querySelectorAll<HTMLImageElement>('flow-image-ingredient-chip img'));
  }

  static referenceIdentity(image: FlowWireImage): string {
    if (isFlowAsbUrl(image.url)) return `url:${canonicalizeFlowMediaUrl(image.url!)}`;
    const name = usableFlowAssetName(image.existingName) || usableFlowAssetName(image.name);
    const id = String(image.id || '').trim();
    if (id && name) return `id:${id}|name:${name}`;
    if (name) return `name:${name}`;
    return id ? `id:${id}` : '';
  }

  static referenceMatches(image: FlowWireImage, chip: HTMLImageElement): boolean {
    const identity = this.referenceIdentity(image);
    const actualUrl = chip.currentSrc || chip.src || chip.getAttribute('src') || '';
    if (!isFlowAsbUrl(actualUrl)) return false;
    const actualSource = canonicalizeFlowMediaUrl(actualUrl);

    // A URL already owned by this Flow project is the strongest identity.
    // If bytes are also supplied, they are the requested input and Flow may
    // create a new library URL when uploading them, so validate by exact name.
    if (isFlowAsbUrl(image.url) && !image.base64) {
      if (canonicalizeFlowMediaUrl(image.url!) === actualSource) return true;
      const verifiedIdentity = this.verifiedReferenceSources.get(actualSource);
      const verified = this.verifiedReferenceInputs.get(chip);
      return !!identity && (
        verifiedIdentity === identity ||
        (verified?.identity === identity && verified.source === actualSource)
      );
    }

    // A chip may be recreated during prompt repair. If this exact URL was
    // already verified for this request, DOM element identity is unnecessary.
    const verifiedIdentity = this.verifiedReferenceSources.get(actualSource);
    if (verifiedIdentity) return verifiedIdentity === identity;

    const expectedName = usableFlowAssetName(image.existingName) || usableFlowAssetName(image.name);
    if (!expectedName) return false;

    const actualName = this.findFlowLibraryName(actualUrl);
    if (actualName) return actualName === expectedName;

    // Flow virtualizes library tiles, so a previously verified asset may no
    // longer have a visible tile. It is safe to use that verification only
    // while the exact same source remains on the same image element.
    const verified = this.verifiedReferenceInputs.get(chip);
    return !!identity && verified?.identity === identity && verified.source === actualSource;
  }

  /** ASB may issue a different signed URL for the same image in ingredient chips. */
  static async sameImagePixels(expected:string,actual:string):Promise<boolean>{
    if(!isFlowAsbUrl(expected)||!isFlowAsbUrl(actual))return false;
    try{
      const load=async(url:string)=>{
        const response=await fetch(url,{credentials:'include'});
        if(!response.ok)throw Error('FLOW_REFERENCE_READ_FAILED');
        const blob=await response.blob();
        if(!blob.type.startsWith('image/')||blob.size>10*1024*1024)throw Error('FLOW_REFERENCE_INVALID');
        return await createImageBitmap(blob);
      };
      const images=await Promise.all([load(expected),load(actual)]);
      try{
        if(Math.abs(images[0].width/images[0].height-images[1].width/images[1].height)>0.01)return false;
        const pixels=images.map(image=>{const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;const ctx=canvas.getContext('2d')!;ctx.drawImage(image,0,0,64,64);return ctx.getImageData(0,0,64,64).data;});
        let difference=0,large=0;
        for(let i=0;i<pixels[0].length;i++){if(i%4===3)continue;const delta=Math.abs(pixels[0][i]-pixels[1][i]);difference+=delta;if(delta>24)large++;}
        return difference/(64*64*3)<5&&large/(64*64*3)<0.02;
      }finally{images.forEach(image=>image.close());}
    }catch{return false;}
  }

  static referenceMismatch(image: FlowWireImage, index: number): Error {
    const expectedName = usableFlowAssetName(image.existingName) || usableFlowAssetName(image.name);
    return Error(
      `FLOW_REFERENCE_MISMATCH: Flow's reference ${index + 1} does not match the image requested by this node${expectedName ? ` (${expectedName})` : ''}. The generation was blocked to prevent using a stale or unverified image.`
    );
  }

  static frameMismatch(slot: 'first' | 'last'): Error {
    const label = slot === 'first' ? 'firstFrame' : 'lastFrame';
    return Error(`FLOW_FRAME_MISMATCH: Flow's ${label} does not match the image requested by this node. The generation was blocked to prevent using a stale or unverified frame.`);
  }

  static async removeStaleReference(chipImage: HTMLImageElement, index: number): Promise<void> {
    const chip = chipImage.closest<HTMLElement>('flow-image-ingredient-chip');
    if (!chip) throw Error(`FLOW_REFERENCE_MISMATCH: Flow's reference ${index + 1} cannot be safely replaced.`);
    // Flow renders the dismiss affordance as a hover overlay containing a
    // material icon (`cancel`). The surrounding `.chip-container` is itself a
    // button that opens the image preview, so matching its textContent and
    // clicking it only previews the stale image instead of removing it.
    const dismissIcon = Array.from(chip.querySelectorAll<HTMLElement>('mat-icon,[data-icon]')).find((element) => {
      const name = `${element.getAttribute('data-icon') || ''} ${element.textContent || ''}`
        .replace(/\s+/g, ' ').trim().toLowerCase();
      return /^(cancel|close|clear|remove|delete|xóa|xoá)$/.test(name);
    });
    const hoverDismiss = dismissIcon?.closest<HTMLElement>('.hover-icon-overlay,[class*="hover-icon-overlay"]');
    const removeAction = Array.from(chip.querySelectorAll<HTMLElement>(
      'button,[role="button"],[mat-icon-button],[aria-label],[title],[data-tooltip]'
    )).find((control) => {
      // Do not use broad descendant text here: it can be the icon text inside
      // the preview button rather than a real remove label.
      const label = [
        control.getAttribute('aria-label'),
        control.getAttribute('title'),
        control.getAttribute('data-tooltip'),
      ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
      const className = typeof control.className === 'string' ? control.className : '';
      return /remove|delete|clear|close|cancel|xóa|xoá|gỡ|loại bỏ/i.test(label) ||
        /remove|delete|dismiss|clear/i.test(className);
    }) || hoverDismiss || dismissIcon;
    if (!removeAction) {
      throw Error(
        `FLOW_REFERENCE_MISMATCH: Flow's reference ${index + 1} is stale and this Flow version exposes no safe remove control. Clear that chip in Flow and retry; the wrong image was not submitted.`
      );
    }
    removeAction.click();
    await this.wait(() => !chip.isConnected || !chip.contains(chipImage), `remove stale Flow reference ${index + 1}`, 5000);
  }

  static async removeStaleFrame(slot: 'first' | 'last'): Promise<void> {
    const frame = this.composer().querySelectorAll<HTMLElement>('.frame-trigger')[slot === 'first' ? 0 : 1];
    if (!frame?.querySelector('img')) return;
    const remove = Array.from(frame.querySelectorAll<HTMLElement>('button,[role="button"]')).find(control =>
      /^(remove|delete|clear|close|cancel|remove (?:start|end|first|last) (?:image|frame)|xóa|xoá|gỡ)(?:\s|$)/i.test(
        [control.getAttribute('aria-label'), control.getAttribute('title'), control.textContent].filter(Boolean).join(' ').trim()
      ));
    if (!remove) throw this.frameMismatch(slot);
    remove.click();
    await this.wait(() => !this.composer().querySelectorAll('.frame-trigger')[slot === 'first' ? 0 : 1]?.querySelector('img'), 'remove incorrect ' + slot + ' frame', 10000);
  }

  static assertFramesReady(request: any) {
    if (!request.frames) return;
    const slots = Array.from(this.composer().querySelectorAll<HTMLElement>('.frame-trigger'));
    for (const [key, index] of [
      ['firstFrame', 0],
      ['lastFrame', 1],
    ] as const) {
      if (!request.frames[key]) continue;
      const slot = slots[index];
      const image = slot?.querySelector<HTMLImageElement>('img');
      if (
        !slot ||
        !image ||
        !image.complete ||
        image.naturalWidth <= 0 ||
        slot.querySelector('.empty-chip,[role=alert],[aria-invalid=true],[aria-busy=true]')
      ) {
        throw Error(
          `FLOW_FRAME_NOT_READY: ${key} was not attached successfully; inspect the Flow frame slot before retrying`
        );
      }
      const expected = request.frames[key];
      const hasExpectedIdentity = !!expected && typeof expected === 'object' &&
        !!(expected.url || expected.base64 || expected.name || expected.existingName || expected.id);
      if (hasExpectedIdentity && !this.referenceMatches(expected, image)) {
        throw this.frameMismatch(key === 'firstFrame' ? 'first' : 'last');
      }
    }
  }

  static assertReferencesReady(request: any) {
    const references = Array.isArray(request?.refMedia) ? request.refMedia : [];
    const requiredCount = references.length;
    if (requiredCount === 0) return;
    const chips = this.images();
    if (chips.length !== requiredCount) {
      throw Error(
        `FLOW_REFERENCE_NOT_ATTACHED: expected exactly ${requiredCount} reference image(s) in composer, found ${chips.length}. Submission blocked.`
      );
    }
    for (const [index, img] of chips.entries()) {
      const chip = img.closest('flow-image-ingredient-chip');
      if (
        !img.complete ||
        img.naturalWidth <= 0 ||
        chip?.querySelector('[role=alert],[aria-invalid=true],[aria-busy=true]') ||
        chip?.getAttribute('aria-busy') === 'true'
      ) {
        throw Error('FLOW_REFERENCE_NOT_ATTACHED: reference thumbnail is still loading or invalid in composer.');
      }
      if (!this.referenceMatches(references[index], img)) throw this.referenceMismatch(references[index], index);
    }
  }

  /** Recheck the attachment count and loaded thumbnails before a guarded resend. */
  static assertTrackedInputsReady(
    referenceCount = 0,
    frames: { first: boolean; last: boolean } = { first: false, last: false },
    references?: FlowWireImage[],
    frameInputs?: { firstFrame?: FlowWireImage; lastFrame?: FlowWireImage }
  ) {
    this.assertReferencesReady({
      refMedia: references || Array.from({ length: Math.max(0, referenceCount) }, () => ({})),
    });
    if (frames.first || frames.last) {
      this.assertFramesReady({ frames: frameInputs || { firstFrame: frames.first ? {} : undefined, lastFrame: frames.last ? {} : undefined } });
    }
  }

  /** Return whether a requested Flow attachment is present and fully loaded. */
  static attachmentReady(slot: 'reference' | 'first' | 'last', index = 0): boolean {
    const composer = this.composer();
    const image = slot === 'reference'
      ? this.images(composer)[index]
      : composer.querySelectorAll<HTMLElement>('.frame-trigger')[slot === 'first' ? 0 : 1]?.querySelector<HTMLImageElement>('img') || null;
    if (!image || !image.complete || image.naturalWidth <= 0) return false;
    const chip = image.closest('flow-image-ingredient-chip, .frame-trigger');
    return !chip?.querySelector('[role=alert],[aria-invalid=true],[aria-busy=true]') && chip?.getAttribute('aria-busy') !== 'true';
  }

  /** Reconcile each slot before retrying; keep verified inputs and uploads. */
  static async attachInputs(request: any, upload: (image: FlowWireImage) => Promise<unknown>) {
    const targets: Array<{ image: FlowWireImage; slot: 'reference' | 'first' | 'last'; index: number }> = request.frames
      ? ([
          request.frames.firstFrame && { image: request.frames.firstFrame, slot: 'first' as const, index: 0 },
          request.frames.lastFrame && { image: request.frames.lastFrame, slot: 'last' as const, index: 0 },
        ].filter(Boolean) as Array<{ image: FlowWireImage; slot: 'first' | 'last'; index: number }>)
      : (request.refMedia || []).map((image: FlowWireImage, index: number) => ({ image, slot: 'reference' as const, index }));
    const attached: any[] = [];
    // Reopening the picker must reuse the original upload, even when indexing
    // is slow. Retain rejected promises too: upload acceptance can be ambiguous.
    const uploads = new Map<FlowWireImage, Promise<unknown>>();
    const uploadOnce = (image: FlowWireImage) => {
      let pending = uploads.get(image);
      if (!pending) { pending = Promise.resolve().then(() => upload(image)); uploads.set(image, pending); }
      return pending;
    };
    const attachmentPresent = (slot: 'reference' | 'first' | 'last', index: number) => {
      const composer = this.composer();
      return slot === 'reference'
        ? this.images(composer).length > index
        : !!composer.querySelectorAll<HTMLElement>('.frame-trigger')[slot === 'first' ? 0 : 1]?.querySelector('img');
    };

    for (const target of targets) {
      const readyMatchesRequest = () => {
        if (!this.attachmentReady(target.slot, target.index)) return false;
        const chip = target.slot === 'reference'
          ? this.images(this.composer())[target.index]
          : this.composer().querySelectorAll<HTMLElement>('.frame-trigger')[target.slot === 'first' ? 0 : 1]?.querySelector<HTMLImageElement>('img');
        return !!chip && this.referenceMatches(target.image, chip);
      };
      const removeUnverifiedReference = async () => {
        if (!this.attachmentReady(target.slot, target.index)) return;
        const chip = target.slot==='reference'?this.images(this.composer())[target.index]:this.composer().querySelectorAll<HTMLElement>('.frame-trigger')[target.slot==='first'?0:1]?.querySelector<HTMLImageElement>('img');
        if (chip && !this.referenceMatches(target.image, chip)) {
          if (target.slot === 'reference') await this.removeStaleReference(chip, target.index);
          else await this.removeStaleFrame(target.slot);
        }
      };
      if (this.attachmentReady(target.slot, target.index)) {
        if (readyMatchesRequest()) continue;
        await removeUnverifiedReference();
      }
      if (attachmentPresent(target.slot, target.index)) {
        await this.wait(() => this.attachmentReady(target.slot, target.index), 'existing Flow input loading', 20000);
        if (readyMatchesRequest()) continue;
        throw Error(`FLOW_INPUT_PRESENT_BUT_INVALID: ${target.slot}${target.slot === 'reference' ? ` ${target.index + 1}` : ''} exists in the composer but is not loaded; refusing to add a duplicate.`);
      }
      let repaired = false;
      let lastError: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (readyMatchesRequest()) { repaired = true; break; }
        try {
          attached.push(await this.attach(target.image, target.slot, uploadOnce));
          await this.wait(readyMatchesRequest, 'verify attached Flow ' + target.slot, 20000);
          repaired = true;
          break;
        } catch (error: any) {
          lastError = error;
          let replacedWrongFrame = false;
          if (readyMatchesRequest()) { repaired = true; break; }
          if (attachmentPresent(target.slot, target.index)) {
            // Selection may have succeeded before a slow thumbnail rerender.
            // Wait for that exact slot instead of inserting another image.
            try { await this.wait(readyMatchesRequest, 'Flow ' + target.slot + ' still loading', 20000); repaired = true; break; }
            catch {
              // A slow picker can reuse the previous slot's selected item.
              // Replace only a loaded, demonstrably wrong frame using its own
              // explicit remove control; never clear the other verified frame.
              if (target.slot === 'reference' || !this.attachmentReady(target.slot, target.index)) throw error;
              await this.removeStaleFrame(target.slot);
              replacedWrongFrame = true;
            }
          }
          if (!replacedWrongFrame && !/FLOW_TIMEOUT|FLOW_UPLOAD_NOT_INDEXED|FLOW_UPLOAD_PICKER_NOT_READY/.test(String(error?.message || error))) throw error;
          if (attempt < 2) {
            console.warn('[AI Workflow Studio] Rechecking missing Flow input', {slot: target.slot, attempt: attempt + 1});
            // Close only the asset picker left by this attachment attempt.
            const search = this.assetSearch();
            if (search) {
              search.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', code:'Escape', bubbles:true}));
              await this.wait(() => !this.assetSearch(), 'close stale Flow asset picker', 5000);
            }
            if (target.slot !== 'reference') await this.pause(1000 * (attempt + 1));
          }
        }
      }
      if (!repaired) throw Error(`FLOW_INPUT_REPAIR_FAILED: ${target.slot} is still missing after three checks: ${String(lastError)}`);
    }
    this.assertFramesReady(request);
    this.assertReferencesReady(request.frames ? {} : request);
    return attached;
  }

  static assetSearch() {
    return Array.from(
      document.querySelectorAll<HTMLInputElement>(
        'input[aria-label="Tìm kiếm thành phần"],input[aria-label="Search assets"]'
      )
    ).find(visible);
  }

  /** Flow's file input change event only starts the upload. Wait for the asset
   * to be indexed in the project library before querying the picker; otherwise
   * the picker can search too early and report a false "no assets found". */
  static uploadedLibraryAsset(name: string): HTMLElement | undefined {
    const candidates = Array.from(document.querySelectorAll<HTMLElement>(
      'flow-grid-tile-container,[role="option"],.asset-title'
    ));
    for (const candidate of candidates) {
      const titleElement = candidate.matches('.asset-title')
        ? candidate
        : candidate.querySelector<HTMLElement>('.asset-title');
      const candidateLabel = (candidate.textContent || '').trim().replace(/\s+/g, ' ');
      const title = titleElement?.textContent?.trim() ||
        (candidate.matches('[role="option"]') &&
          [name, name + ' Hình ảnh', name + ' Image'].includes(candidateLabel)
          ? name
          : undefined);
      const label = usableFlowAssetName(candidate.getAttribute('aria-label') || '');
      if (title !== name && label !== name) continue;
      const tile = titleElement?.closest<HTMLElement>('flow-grid-tile-container,[role="option"]') || candidate;
      const tileText = (tile.textContent || '').replace(/\\s+/g, ' ');
      // Flow can render an optimistic upload card with its filename before the
      // server has committed it to the project library. That card is not yet
      // searchable from the asset picker. Require Flow's persisted media ID
      // and ASB URL before treating the upload as indexed.
      const committedImage = Array.from(tile.querySelectorAll<HTMLImageElement>('img')).some((img) => {
        const src = img.currentSrc || img.src || img.getAttribute('src') || '';
        return !!img.getAttribute('data-media-id') && isFlowAsbUrl(src);
      });
      if (
        !committedImage ||
        /Đang tải lên|Uploading/i.test(tileText) ||
        tile.querySelector('[role="progressbar"],mat-progress-spinner') ||
        tile.getAttribute('aria-disabled') === 'true' ||
        tile.getAttribute('aria-busy') === 'true'
      ) continue;
      return tile;
    }
    return undefined;
  }

  static flowLibraryAssetUrl(name: string): string {
    const tile = this.uploadedLibraryAsset(name);
    if (!tile) return '';
    const image = Array.from(tile.querySelectorAll<HTMLImageElement>('flow-image-tile img,img')).find((candidate) => {
      const src = candidate.currentSrc || candidate.src || candidate.getAttribute('src') || '';
      return isFlowAsbUrl(src);
    });
    const src = image?.currentSrc || image?.src || image?.getAttribute('src') || '';
    return isFlowAsbUrl(src) ? canonicalizeFlowMediaUrl(src) : '';
  }

  /**
   * Resolves the Flow project library asset name for a /asb/ URL by matching
   * normalized image URLs across current project tiles (src & currentSrc).
   */
  static findFlowLibraryName(url?: string): string {
    if (!isFlowAsbUrl(url)) return '';
    const target = canonicalizeFlowMediaUrl(url!);
    if (!target) return '';

    const tiles = Array.from(document.querySelectorAll<HTMLElement>('flow-grid-tile-container'));
    const tileMatches = (tile: HTMLElement, selector: string) =>
      Array.from(tile.querySelectorAll<HTMLImageElement>(selector)).some((img) => {
        const candidates = [img.currentSrc, img.src, img.getAttribute('src')].filter(Boolean) as string[];
        return candidates.some((src) => canonicalizeFlowMediaUrl(src) === target);
      });

    const matchedTile =
      tiles.find((tile) => tileMatches(tile, 'flow-image-tile img')) ||
      tiles.find((tile) => tileMatches(tile, 'img'));

    if (!matchedTile) return '';
    const label =
      usableFlowAssetName(matchedTile.getAttribute('aria-label') || '') ||
      usableFlowAssetName(matchedTile.querySelector('.asset-title')?.textContent || '');
    return label;
  }

  static async openPicker(slot: 'reference' | 'first' | 'last') {
    // Do not let the previous frame's overlay capture the next frame click.
    const previous = this.assetSearch();
    if (previous) {
      previous.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', code:'Escape', bubbles:true}));
      await this.wait(() => !this.assetSearch(), 'previous frame picker closed', 10000);
    }
    const composer = this.composer();
    if (slot === 'reference') {
      const trigger = this.button(['Thêm thành phần vào ô nhập câu lệnh', 'Add to prompt'], composer);
      if (trigger.getAttribute('aria-expanded') !== 'true' || !this.assetSearch()) trigger.click();
    } else {
      const slots = Array.from(composer.querySelectorAll<HTMLElement>('.frame-trigger'));
      const trigger = slots[slot === 'first' ? 0 : 1];
      if (!trigger) throw Error('FLOW_FRAME_SLOT_MISSING');
      const empty = trigger.querySelector<HTMLButtonElement>('button.empty-chip');
      if (!empty) throw Error('FLOW_FRAME_ALREADY_OCCUPIED');
      empty.click();
    }
    // Flow's current picker is a CDK overlay without role=listbox, including when empty.
    await this.wait(() => this.assetSearch(), 'asset picker');
    // Flow needs a short settle only for start/end frame controls. Prompt
    // references and earlier workflow nodes already run reliably without it.
    if (slot !== 'reference') await this.pause(700);
  }

  static async attach(
    image: FlowWireImage,
    slot: 'reference' | 'first' | 'last',
    upload: (image: FlowWireImage) => Promise<unknown>
  ) {
    const before = this.images().length;
    const beforeVideos = this.composer().querySelectorAll('flow-video-ingredient-chip').length;

    const flowLibraryName = !image.base64 ? this.findFlowLibraryName(image.url) : '';
    const reuploadAsb = !image.base64 && isFlowAsbUrl(image.url) && !flowLibraryName;
    const preResolvedName =
      flowLibraryName || usableFlowAssetName(image.existingName) || usableFlowAssetName(image.name);

    if (!image.base64 && !reuploadAsb && !preResolvedName) {
      throw Error(
        'FLOW_LIBRARY_ASSET_NOT_FOUND: generated Flow image is no longer in the open project library. Re-run the preceding image node first.'
      );
    }

    await this.openPicker(slot);
    const uploaded = image.base64 || reuploadAsb ? ((await upload(image)) as { name?: string } | null) : null;
    const expectedName = uploaded?.name || preResolvedName;
    if (!expectedName) {
      throw Error(
        'FLOW_LIBRARY_ASSET_NOT_FOUND: generated Flow image is no longer in the open project library. Re-run the preceding image node first.'
      );
    }

    // attachFlowFileInPage resolves after dispatching Flow's normal file-input
    // events. The provider handles the upload asynchronously, so don't search
    // for the filename until Flow exposes the completed asset in its library.
    if (uploaded) {
      try {
        await this.wait(
          () => this.uploadedLibraryAsset(expectedName),
          'Flow upload indexed ' + expectedName,
          60000
        );
      } catch (error: any) {
        throw Error(
          `FLOW_UPLOAD_NOT_INDEXED: Flow did not show ${expectedName} in the project library after 60 seconds. Check the upload in Flow before retrying. (${error?.message || error})`
        );
      }
    }

    // Some Flow builds dismiss the picker while accepting the upload. Reopen it
    // before searching so the uploaded library entry is queried in the right UI.
    const currentSearch = this.assetSearch();
    if (!currentSearch) await this.openPicker(slot);
    const activeSearch = await this.wait(() => this.assetSearch(), 'asset search after upload');
    const activeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const searchByName = (value: string) => {
      activeSetter.call(activeSearch, value);
      activeSearch.dispatchEvent(new Event('input', { bubbles: true }));
    };

    searchByName(expectedName);
    const expectedSource = isFlowAsbUrl(image.url) && !image.base64 && !reuploadAsb
      ? canonicalizeFlowMediaUrl(image.url!)
      : this.flowLibraryAssetUrl(expectedName);
    const optionSource = (option: HTMLElement) => {
      const urls = Array.from(option.querySelectorAll<HTMLImageElement>('img'))
        .flatMap((img) => [img.currentSrc, img.src, img.getAttribute('src')])
        .filter((value): value is string => !!value);
      return urls.map((url) => isFlowAsbUrl(url) ? canonicalizeFlowMediaUrl(url) : '')
        .find((url) => !!url) || '';
    };
    const exactOptions = (name: string) =>
      Array.from(document.querySelectorAll<HTMLElement>('[role=option]')).filter((e) => {
        const label = (e.textContent || '').trim().replace(/\s+/g, ' ');
        const title = e.querySelector('.asset-title')?.textContent?.trim();
        const kind = e.querySelector('.type-subtitle')?.textContent?.trim();
        const correct =
          title !== undefined
            ? title === name && (!kind || ['Hình ảnh', 'Image'].includes(kind))
            : label === name || label === name + ' Hình ảnh' || label === name + ' Image';
        return (
          correct &&
          e.isConnected && !e.closest('[hidden],[aria-hidden="true"]') &&
          getComputedStyle(e).display !== 'none' &&
          !/Đang tải lên|Uploading/i.test(label) &&
          !e.querySelector('[role=progressbar],mat-progress-spinner') &&
          e.getAttribute('aria-disabled') !== 'true' &&
          e.getAttribute('aria-busy') !== 'true'
        );
      });

    const findExactOption = (name: string) => {
      const matches = exactOptions(name);
      if (expectedSource) return matches.find((option) => optionSource(option) === expectedSource);
      if (matches.length <= 1) return matches[0];

      // Flow can show several generated assets with the same prompt-derived
      // title. Resolve those by the exact ASB media URL captured from the
      // requested node; never pick the first same-named image in that case.
      if (expectedSource) {
        return matches.find((option) => optionSource(option) === expectedSource);
      }
      return undefined;
    };

    // Exact name plus source, held stable after search debounce. A broad prefix
    // can silently reuse the first frame, so never fall back to its first match.
    const readExactOption = () => findExactOption(expectedName);
    const option = slot === 'reference'
      ? await this.wait(readExactOption, 'exact Flow image', 45000)
      : await this.waitStable(readExactOption, 'stable exact Flow frame image', 45000);
    const selectedOptionSource = optionSource(option);
    option.click();
    const attachedChip = () => {
      if (this.composer().querySelectorAll('flow-video-ingredient-chip').length > beforeVideos) {
        throw Error(
          'FLOW_WRONG_REFERENCE_TYPE: selected a video instead of the uploaded image; clear the Flow draft before retrying'
        );
      }
      const images = this.images();
      if (slot === 'reference') return images.length > before && images.at(-1);
      return this.composer().querySelectorAll('.frame-trigger')[slot === 'first' ? 0 : 1]?.querySelector<HTMLImageElement>('img');
    };
    // Existing assets can attach immediately on selection, without a confirmation button.
    const next = await this.wait(
      () =>
        attachedChip() ||
        this.buttons().find(
          (e) =>
            !this.composer().contains(e) &&
            ['Thêm vào câu lệnh', 'Add to prompt'].includes(text(e)) &&
            !e.disabled
        ),
      'asset selection'
    );
    if (next instanceof HTMLButtonElement) next.click();
    let chip = await this.wait(attachedChip, 'reference attached', 45000);
    const readAttachedSource = () => {
      const live = attachedChip();
      if (!(live instanceof HTMLImageElement) || !live.complete || live.naturalWidth <= 0 || live.closest('[aria-busy=true]')) return false;
      chip = live;
      return live.currentSrc || live.src || false;
    };
    if (slot === 'reference') {
      await this.wait(readAttachedSource, 'attached image loaded after Flow rerender', 45000);
    } else {
      await this.waitStable(readAttachedSource, 'attached frame stable after Flow rerender', 45000);
    }
    if (slot === 'reference') {
      const actualSource = chip.currentSrc || chip.src || chip.getAttribute('src') || '';
      if (!isFlowAsbUrl(actualSource)) {
        throw Error(`FLOW_REFERENCE_MISMATCH: Flow did not expose a verifiable image source for ${expectedName}. Submission blocked.`);
      }
      const actualCanonicalSource = canonicalizeFlowMediaUrl(actualSource);
      const selectedLibraryName = this.findFlowLibraryName(actualSource);
      const pickerSourceMatchesRequest = !!expectedSource && selectedOptionSource === expectedSource;
      const actualNameConflicts = !!selectedLibraryName && selectedLibraryName !== expectedName;
      const sourceToVerify=expectedSource||selectedOptionSource;
      const exactImage=!!sourceToVerify&&(actualCanonicalSource===sourceToVerify||await this.sameImagePixels(sourceToVerify,actualSource));
      if (!exactImage) {
        throw Error(`FLOW_REFERENCE_MISMATCH: selected Flow asset ${expectedName} does not match the requested image. Submission blocked.`);
      }
      const identity = this.referenceIdentity(image);
      if (identity) {
        this.verifiedReferenceInputs.set(chip, { identity, source: actualCanonicalSource });
        this.verifiedReferenceSources.set(actualCanonicalSource, identity);
        if (this.verifiedReferenceSources.size > 128) {
          const oldest = this.verifiedReferenceSources.keys().next().value;
          if (oldest) this.verifiedReferenceSources.delete(oldest);
        }
      }
    } else {
      const actualSource = chip.currentSrc || chip.src || chip.getAttribute('src') || '';
      if (!isFlowAsbUrl(actualSource)) throw this.frameMismatch(slot);
      const actualCanonicalSource = canonicalizeFlowMediaUrl(actualSource);
      const selectedLibraryName = this.findFlowLibraryName(actualSource);
      const pickerSourceMatchesRequest = !!expectedSource && selectedOptionSource === expectedSource;
      const actualNameConflicts = !!selectedLibraryName && selectedLibraryName !== expectedName;
      const sourceToVerify=expectedSource||selectedOptionSource;
      const exactImage=!!sourceToVerify&&(actualCanonicalSource===sourceToVerify||await this.sameImagePixels(sourceToVerify,actualSource));
      if (!exactImage) {
        throw this.frameMismatch(slot);
      }
      const identity = this.referenceIdentity(image);
      if (identity) {
        this.verifiedReferenceInputs.set(chip, { identity, source: actualCanonicalSource });
        this.verifiedReferenceSources.set(actualCanonicalSource, identity);
        if (this.verifiedReferenceSources.size > 128) {
          const oldest = this.verifiedReferenceSources.keys().next().value;
          if (oldest) this.verifiedReferenceSources.delete(oldest);
        }
      }
    }
    return {
      name: option.querySelector('.asset-title')?.textContent?.trim() || expectedName,
      slot,
      src: chip.src,
    };
  }

  static async prepare(request: any, upload: (image: FlowWireImage) => Promise<unknown>) {
    const composer = this.composer();
    const existingPrompt = (this.editor()?.innerText || '').trim().replace(/\s+/g, ' ');
    const requestedPrompt = String(request.prompt || '').trim().replace(/\s+/g, ' ');
    const existingImages = this.images().length;
    const requiredImages = Array.isArray(request.refMedia) ? request.refMedia.length : 0;
    const frameSlots = Array.from(composer.querySelectorAll<HTMLElement>('.frame-trigger'));
    const existingFirst = !!frameSlots[0]?.querySelector('img');
    const existingLast = !!frameSlots[1]?.querySelector('img');
    const occupied = !!(existingPrompt || existingImages || existingFirst || existingLast || composer.querySelector('flow-video-ingredient-chip'));
    // Flow can leave a verified draft behind when activation was interrupted. Resume
    // only when its full prompt and attachment shape belong to this request.
    if (occupied && (
      !requestedPrompt || (!!existingPrompt && existingPrompt !== requestedPrompt) ||
      !!composer.querySelector('flow-video-ingredient-chip') ||
      existingImages > requiredImages ||
      (existingFirst && !request.frames?.firstFrame) ||
      (existingLast && !request.frames?.lastFrame) ||
      (request.frames && existingImages > 0)
    )) {
      throw Error('FLOW_DRAFT_NOT_EMPTY: current Flow draft differs from this node; save or clear it before retrying');
    }
    // When resuming the exact same prompt with the expected number of reference
    // chips, replace any stale/unverified image before attaching the requested
    // one. This prevents a prior product's photo from silently becoming input.
    if (requestedPrompt && existingPrompt === requestedPrompt && !request.frames && requiredImages > 0 && existingImages === requiredImages) {
      const refs = this.images(composer);
      for (let index = refs.length - 1; index >= 0; index--) {
        if (this.attachmentReady('reference', index) && this.referenceMatches(request.refMedia[index], refs[index])) continue;
        await this.removeStaleReference(refs[index], index);
      }
    }
    await this.configure(request);
    const attached = await this.attachInputs(request, upload);
    return attached;
  }
}
