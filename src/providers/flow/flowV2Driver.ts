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

  /** Flow can take a while to finish uploading and indexing a newly selected file. */
  static async waitAtInterval<T>(
    read: () => T | undefined | null | false,
    description: string,
    intervalMs = 5000
  ): Promise<T> {
    let checks = 0;
    while (true) {
      const value = read();
      if (value) return value;
      checks += 1;
      if (checks % 12 === 0) console.info('[FlowV2Driver] Still waiting for uploaded image in Flow library:', description);
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }

  static selected(e: Element) {
    return e.getAttribute('aria-checked') === 'true' || e.getAttribute('aria-selected') === 'true' ||
      e.getAttribute('aria-pressed') === 'true' || e.getAttribute('data-state') === 'checked';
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
    // Flow may replace its composer/button subtree after a setting is applied.
    // Keep no trigger reference across those rerenders.
    const openTrigger = this.button(['Điều kiện kích hoạt cài đặt', 'Settings trigger'], this.composer());
    // Flow may keep the settings panel open from a previous run. Ensure it is
    // open without toggling an already-open panel closed.
    if (!this.settingsPanelOpen()) openTrigger.click();
    await this.radio(request.mediaType === 'Video' ? ['Video'] : ['Hình ảnh', 'Image']);
    if (request.mediaType === 'Video') {
      await this.radio(request.frames ? ['Khung hình', 'Frames'] : ['Thành phần', 'Ingredients']);
    }
    if (request.ratio) await this.ratio(request.ratio);
    await this.radio(['x1']);
    if (request.model && !['current', 'current-image', 'current-video'].includes(String(request.model).toLowerCase())) {
      const canonicalModel = String(request.model).toLowerCase().replace(/[^a-z0-9.]+/g, '');
      const models: Record<string, string> = {
        'nanobanana2.1': 'Nano Banana 2.1',
        'nanobananapro': 'Nano Banana Pro',
        'nanobanana2lite': 'Nano Banana 2 Lite',
      };
      const name = models[canonicalModel];
      if (!name || request.mediaType === 'Video') {
        // Saved canvases can retain an older Flow model ID (or a video model
        // name from another provider). Keep the currently selected Flow model
        // instead of aborting the whole run on a stale selector value.
        const warning = `FLOW_MODEL_UNAVAILABLE: requested '${request.model}'; kept the model currently selected in Flow.`;
        this.lastConfigurationWarnings.push(warning);
        console.warn('[AI Workflow Studio] Flow model fallback', JSON.stringify({ requested: request.model, mediaType: request.mediaType }));
      } else {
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
      if (
        !Array.from(document.querySelectorAll('*')).some(
          (e) =>
            e.children.length === 0 &&
            new RegExp(`^(Độ dài|Length) ${wanted} (giây|seconds)$`, 'i').test(e.textContent?.trim() || '')
        )
      ) {
        const warning = `FLOW_DURATION_UNAVAILABLE: requested ${request.duration}; kept Flow's current duration because the control is not available.`;
        this.lastConfigurationWarnings.push(warning);
        console.warn('[AI Workflow Studio] Flow duration fallback', JSON.stringify({ requested: request.duration }));
      }
    }
    const closeTrigger = this.button(['Điều kiện kích hoạt cài đặt', 'Settings trigger'], this.composer());
    // Flow can close this panel as a side effect of changing settings. Clicking
    // its toggle in that state reopens it and causes a false "settings close"
    // timeout, so only click when the panel is still open.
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

    // Some Flow layouts expose the popover only through its radio controls.
    // Require both media type and quantity controls to avoid unrelated radios.
    const radios = Array.from(document.querySelectorAll<HTMLElement>('[role="radio"]')).map((radio) => text(radio).toLowerCase());
    const hasMediaSetting = radios.some((label) => ['image', 'hình ảnh', 'video'].includes(label));
    const hasQuantitySetting = radios.some((label) => /^x1$/.test(label));
    return hasMediaSetting && hasQuantitySetting;
  }

  static images(root: ParentNode = this.composer()) {
    return Array.from(root.querySelectorAll<HTMLImageElement>('flow-image-ingredient-chip img'));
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
    }
  }

  static assertReferencesReady(request: any) {
    const requiredCount = Array.isArray(request?.refMedia) ? request.refMedia.length : 0;
    if (requiredCount === 0) return;
    const chips = this.images();
    if (chips.length < requiredCount) {
      throw Error(
        `FLOW_REFERENCE_NOT_ATTACHED: expected ${requiredCount} reference image(s) in composer, found ${chips.length}. Submission blocked.`
      );
    }
    for (const img of chips.slice(-requiredCount)) {
      const chip = img.closest('flow-image-ingredient-chip');
      if (
        !img.complete ||
        img.naturalWidth <= 0 ||
        chip?.querySelector('[role=alert],[aria-invalid=true],[aria-busy=true]') ||
        chip?.getAttribute('aria-busy') === 'true'
      ) {
        throw Error('FLOW_REFERENCE_NOT_ATTACHED: reference thumbnail is still loading or invalid in composer.');
      }
    }
  }

  /** Recheck the attachment count and loaded thumbnails before a guarded resend. */
  static assertTrackedInputsReady(referenceCount = 0, frames: { first: boolean; last: boolean } = { first: false, last: false }) {
    this.assertReferencesReady({ refMedia: Array.from({ length: Math.max(0, referenceCount) }, () => ({})) });
    if (frames.first || frames.last) {
      this.assertFramesReady({ frames: { firstFrame: frames.first ? {} : undefined, lastFrame: frames.last ? {} : undefined } });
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

  /**
   * Attach all requested reference/frame inputs. If an attach action failed and
   * the corresponding slot is still empty, retry that attachment once. A slot
   * that already contains an invalid/loading image is reported instead of
   * attaching a duplicate.
   */
  static async attachInputs(request: any, upload: (image: FlowWireImage) => Promise<unknown>) {
    const targets: Array<{ image: FlowWireImage; slot: 'reference' | 'first' | 'last'; index: number }> = request.frames
      ? ([
          request.frames.firstFrame && { image: request.frames.firstFrame, slot: 'first' as const, index: 0 },
          request.frames.lastFrame && { image: request.frames.lastFrame, slot: 'last' as const, index: 0 },
        ].filter(Boolean) as Array<{ image: FlowWireImage; slot: 'first' | 'last'; index: number }>)
      : (request.refMedia || []).map((image: FlowWireImage, index: number) => ({ image, slot: 'reference' as const, index }));
    const attached: any[] = [];
    const attachmentPresent = (slot: 'reference' | 'first' | 'last', index: number) => {
      const composer = this.composer();
      return slot === 'reference'
        ? this.images(composer).length > index
        : !!composer.querySelectorAll<HTMLElement>('.frame-trigger')[slot === 'first' ? 0 : 1]?.querySelector('img');
    };

    for (const target of targets) {
      if (this.attachmentReady(target.slot, target.index)) continue;
      if (attachmentPresent(target.slot, target.index)) {
        throw Error(`FLOW_INPUT_PRESENT_BUT_INVALID: ${target.slot}${target.slot === 'reference' ? ` ${target.index + 1}` : ''} exists in the composer but is not loaded; refusing to add a duplicate.`);
      }
      try {
        attached.push(await this.attach(target.image, target.slot, upload));
      } catch (firstError: any) {
        // Once Flow has accepted the file input, a missing library tile means
        // indexing is still pending or ambiguous. Re-uploading here creates
        // duplicate assets and can leave the picker searching too early.
        if (/FLOW_UPLOAD_ACCEPTED_ASSET_NOT_INDEXED/.test(String(firstError?.message || firstError))) throw firstError;
        if (this.attachmentReady(target.slot, target.index)) continue;
        if (attachmentPresent(target.slot, target.index)) {
          throw Error(`FLOW_INPUT_PRESENT_BUT_INVALID: ${target.slot} was selected but did not finish loading (${firstError?.message || firstError}).`);
        }
        try {
          attached.push(await this.attach(target.image, target.slot, upload));
        } catch (repairError: any) {
          if (this.attachmentReady(target.slot, target.index)) continue;
          throw Error(`FLOW_INPUT_REPAIR_FAILED: could not attach missing ${target.slot}${target.slot === 'reference' ? ` ${target.index + 1}` : ''}; first attempt: ${firstError?.message || firstError}; repair attempt: ${repairError?.message || repairError}`);
        }
      }
      if (!this.attachmentReady(target.slot, target.index)) {
        throw Error(`FLOW_INPUT_NOT_VERIFIED: ${target.slot}${target.slot === 'reference' ? ` ${target.index + 1}` : ''} is not ready after attachment.`);
      }
    }
    return attached;
  }

  static assetSearch() {
    return Array.from(
      document.querySelectorAll<HTMLInputElement>(
        'input[aria-label="Tìm kiếm thành phần"],input[aria-label="Search assets"]'
      )
    ).find(visible);
  }

  static assetPickerRoot(search = this.assetSearch()): ParentNode {
    return search?.closest<HTMLElement>('.cdk-overlay-pane,[role="dialog"],mat-dialog-container') || document;
  }

  static assetFilterIsSelected(element: HTMLElement): boolean {
    return (
      element.getAttribute('aria-selected') === 'true' ||
      element.getAttribute('aria-pressed') === 'true' ||
      element.getAttribute('aria-checked') === 'true' ||
      element.getAttribute('aria-current') === 'true' ||
      ['active', 'selected', 'checked'].includes(element.getAttribute('data-state') || '') ||
      /(^|[\s_-])(active|selected|checked)([\s_-]|$)/i.test(String(element.className || ''))
    );
  }

  static async selectImageAssetFilter() {
    const search = await this.wait(() => this.assetSearch(), 'asset search before image upload');
    const root = this.assetPickerRoot(search);
    const controls = () =>
      Array.from(root.querySelectorAll<HTMLElement>('button,[role="tab"],[role="button"],[role="menuitem"]')).filter(visible);
    const findImageFilter = () =>
      controls().find((element) => {
        const labels = [
          element.getAttribute('aria-label'),
          element.getAttribute('title'),
          element.querySelector('.toggle-text')?.textContent,
          element.textContent,
        ]
          .filter(Boolean)
          .map((value) => String(value).trim().replace(/\s+/g, ' ').toLowerCase());
        return labels.some((label) => ['hình ảnh', 'images', 'image'].includes(label));
      });

    const imageFilter = await this.wait(findImageFilter, 'Flow image library filter');
    if (!this.assetFilterIsSelected(imageFilter)) imageFilter.click();

    const hasSelectionReadback = () =>
      controls().some((element) =>
        ['aria-selected', 'aria-pressed', 'aria-checked', 'aria-current', 'data-state'].some((name) =>
          element.hasAttribute(name)
        ) || /(^|[\s_-])(active|selected|checked)([\s_-]|$)/i.test(String(element.className || ''))
      );
    await this.wait(
      () => {
        const current = findImageFilter();
        if (!current) return undefined;
        return !hasSelectionReadback() || this.assetFilterIsSelected(current) ? current : undefined;
      },
      'Flow image filter readback',
      5000
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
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
    // The Flow picker remembers its last media category (the screenshot showed
    // Video selected). Force Images before clearing search or uploading bytes.
    await this.selectImageAssetFilter();
    const search = await this.wait(() => this.assetSearch(), 'asset search');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const setSearch = (value: string) => {
      const currentSearch = this.assetSearch() || search;
      setter.call(currentSearch, value);
      currentSearch.dispatchEvent(new Event('input', { bubbles: true }));
    };

    const previousAssetNames = new Set(
      Array.from(document.querySelectorAll('[role=option] .asset-title'))
        .map((e) => e.textContent?.trim())
        .filter(Boolean) as string[]
    );

    const stableId = String(image.id || '').replace(/[^a-z0-9_-]/gi, '_');
    const prefix = 'ai-studio-' + stableId + '-';
    // Keep the picker unfiltered while Flow handles the file input. Searching
    // for the generated name before upload/indexing completes made Flow show an
    // empty picker, then the node timed out even though the upload was running.
    if (search.value) {
      setSearch('');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const uploaded = image.base64 || reuploadAsb ? ((await upload(image)) as { name?: string } | null) : null;
    const expectedName = uploaded?.name || preResolvedName;
    if (!expectedName) {
      throw Error(
        'FLOW_LIBRARY_ASSET_NOT_FOUND: generated Flow image is no longer in the open project library. Re-run the preceding image node first.'
      );
    }

    const isReadyImageOption = (e: HTMLElement) => {
        const label = (e.textContent || '').trim().replace(/\s+/g, ' ');
        const kind = e.querySelector('.type-subtitle')?.textContent?.trim();
        return (
          (!kind || ['Hình ảnh', 'Image'].includes(kind)) &&
          !/Đang tải lên|Uploading/i.test(label) &&
          !e.querySelector('[role=progressbar],mat-progress-spinner') &&
          e.getAttribute('aria-disabled') !== 'true' &&
          e.getAttribute('aria-busy') !== 'true'
        );
    };
    const findExactOption = (name: string) =>
      Array.from(document.querySelectorAll<HTMLElement>('[role=option]')).find((e) => {
        const label = (e.textContent || '').trim().replace(/\s+/g, ' ');
        const title = e.querySelector('.asset-title')?.textContent?.trim();
        const correct =
          title !== undefined
            ? title === name
            : label === name || label === name + ' Hình ảnh' || label === name + ' Image';
        return correct && isReadyImageOption(e);
      });

    let option: HTMLElement;
    if (uploaded) {
      // The upload callback only confirms that the file input received the
      // bytes; Flow uploads and indexes the asset asynchronously afterwards.
      // Keep the picker unfiltered and check every five seconds until Flow
      // exposes a selectable tile, then search for its actual displayed name.
      option = await this.waitAtInterval(() => {
        const exact = findExactOption(expectedName);
        if (exact) return exact;
        if (!stableId) return undefined;
        return Array.from(document.querySelectorAll<HTMLElement>('[role=option]')).find((e) => {
          const title = e.querySelector('.asset-title')?.textContent?.trim() || '';
          return (
            title.startsWith(prefix) &&
            /\.(png|jpe?g|webp)$/i.test(title) &&
            !previousAssetNames.has(title) &&
            isReadyImageOption(e)
          );
        });
      }, 'new uploaded image ready in project library: ' + expectedName);

      const actualName = option.querySelector('.asset-title')?.textContent?.trim() || expectedName;
      setSearch(actualName);
      option = await this.wait(
        () => findExactOption(actualName),
        'uploaded image search result ' + actualName,
        20000
      );
    } else {
      setSearch(expectedName);
      option = await this.wait(
        () => findExactOption(expectedName),
        'existing image ' + expectedName,
        20000
      );
    }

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
    const chip = await this.wait(attachedChip, 'reference attached');
    await this.wait(() => chip.complete && chip.naturalWidth > 0 && !chip.closest('[aria-busy=true]'), 'reference loaded');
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
      !requestedPrompt || existingPrompt !== requestedPrompt ||
      !!composer.querySelector('flow-video-ingredient-chip') ||
      existingImages > requiredImages ||
      (existingFirst && !request.frames?.firstFrame) ||
      (existingLast && !request.frames?.lastFrame) ||
      (request.frames && existingImages > 0)
    )) {
      throw Error('FLOW_DRAFT_NOT_EMPTY: current Flow draft differs from this node; save or clear it before retrying');
    }
    await this.configure(request);
    const attached = await this.attachInputs(request, upload);
    return attached;
  }
}
