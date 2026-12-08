"use strict";
(() => {
  // src/providers/flow/mediaTransport.ts
  function isFlowAsbUrl(url) {
    return typeof url === "string" && /^https:\/\/flow\.google\.com\/asb\//i.test(url.trim());
  }
  function canonicalizeFlowMediaUrl(url) {
    const trimmed = String(url || "").trim();
    if (!trimmed) return "";
    try {
      const parsed = new URL(trimmed);
      const cleanPath = parsed.pathname.replace(/=(?:[swh]\d+|s0)[^/]*$/i, "");
      return parsed.origin + cleanPath;
    } catch {
      return trimmed.split(/[?#]/)[0].replace(/=(?:[swh]\d+|s0)[^/]*$/i, "");
    }
  }
  function usableFlowAssetName(value) {
    if (typeof value !== "string") return "";
    const trimmed = value.trim();
    if (!trimmed || isFlowAsbUrl(trimmed) || /^data:/i.test(trimmed)) return "";
    return trimmed;
  }

  // src/providers/flow/flowV2Driver.ts
  var text = (e) => (e.querySelector(".toggle-text")?.textContent || e.getAttribute("aria-label") || e.textContent || "").trim().replace(/\s+/g, " ");
  var visible = (e) => !e.hidden && e.getAttribute("aria-hidden") !== "true";
  var FlowV2Driver = class {
    static lastConfigurationWarnings = [];
    static composer() {
      const e = document.querySelector("flow-base-prompt-box");
      if (!e) throw Error("FLOW_COMPOSER_NOT_FOUND");
      return e;
    }
    static editor() {
      return this.composer().querySelector("[contenteditable=true][role=textbox]");
    }
    static buttons(root = document) {
      return Array.from(root.querySelectorAll("button")).filter(visible);
    }
    static button(names, root = document) {
      const b = this.buttons(root).find((e) => names.some((n) => text(e).toLowerCase() === n.toLowerCase()));
      if (!b) throw Error("FLOW_CONTROL_NOT_FOUND: " + names.join("/"));
      return b;
    }
    static async wait(read, description, ms = 15e3) {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        const v = read();
        if (v) return v;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw Error("FLOW_TIMEOUT: " + description);
    }
    /** Flow can take a while to finish uploading and indexing a newly selected file. */
    static async waitAtInterval(read, description, intervalMs = 5e3, timeoutMs = 12e4) {
      const deadline = Date.now() + timeoutMs;
      let checks = 0;
      while (Date.now() < deadline) {
        const value = read();
        if (value) return value;
        checks += 1;
        if (checks % 12 === 0) console.info("[FlowV2Driver] Still waiting for uploaded image in Flow library:", description);
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
      }
      throw Error(
        "FLOW_UPLOAD_ACCEPTED_ASSET_NOT_INDEXED: Flow accepted the file, but the image did not appear in the project library within " + Math.round(timeoutMs / 1e3) + " seconds: " + description
      );
    }
    static selected(e) {
      return e.getAttribute("aria-checked") === "true" || e.getAttribute("aria-selected") === "true" || e.getAttribute("aria-pressed") === "true" || e.getAttribute("data-state") === "checked";
    }
    static async radio(names) {
      const find = () => this.buttons().find((e) => e.getAttribute("role") === "radio" && names.includes(text(e)));
      const b = await this.wait(find, names.join("/"));
      if (!this.selected(b)) b.click();
      await this.wait(() => find() && this.selected(find()), "readback " + names.join("/"));
    }
    /** Flow has changed the aspect-ratio control from radios to a dropdown in some UI versions. */
    static async ratio(name) {
      const label = (e) => [e.getAttribute("aria-label"), e.getAttribute("title"), text(e)].filter(Boolean).join(" ").trim().replace(/\s+/g, " ");
      const hasRatio = (e) => new RegExp(`(^|[^0-9:])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^0-9:])`).test(label(e));
      const isRatioTrigger = (e) => /aspect.?ratio|tỷ lệ khung hình|aspect ratio/i.test(`${e.getAttribute("aria-label") || ""} ${e.className?.toString() || ""}`);
      const controls = () => Array.from(document.querySelectorAll(
        'button,[role="radio"],[role="option"],[role="menuitem"]'
      )).filter(visible);
      const choice = () => controls().find((e) => hasRatio(e) && ["radio", "option", "menuitem"].includes(e.getAttribute("role") || ""));
      let option = choice();
      if (!option) {
        const trigger = controls().find((e) => e instanceof HTMLButtonElement && (isRatioTrigger(e) || e.hasAttribute("aria-haspopup") || e.hasAttribute("aria-expanded")) && (isRatioTrigger(e) || hasRatio(e)));
        if (trigger) {
          if (isRatioTrigger(trigger) && hasRatio(trigger)) return;
          if (trigger.getAttribute("aria-expanded") !== "true") trigger.click();
          option = await this.wait(choice, `aspect ratio option ${name}`);
        }
      }
      if (option) {
        if (!this.selected(option)) option.click();
        await this.wait(() => {
          const current = choice();
          return current && this.selected(current) ? current : void 0;
        }, `aspect ratio readback ${name}`);
        return;
      }
      throw Error(`FLOW_RATIO_CONTROL_NOT_FOUND: Flow did not expose ${name} as a selectable or readable value`);
    }
    static async configure(request) {
      this.lastConfigurationWarnings = [];
      const openTrigger = this.button(["\u0110i\u1EC1u ki\u1EC7n k\xEDch ho\u1EA1t c\xE0i \u0111\u1EB7t", "Settings trigger"], this.composer());
      if (!this.settingsPanelOpen()) openTrigger.click();
      await this.radio(request.mediaType === "Video" ? ["Video"] : ["H\xECnh \u1EA3nh", "Image"]);
      if (request.mediaType === "Video") {
        await this.radio(request.frames ? ["Khung h\xECnh", "Frames"] : ["Th\xE0nh ph\u1EA7n", "Ingredients"]);
      }
      if (request.ratio) await this.ratio(request.ratio);
      await this.radio(["x1"]);
      if (request.model && !["current", "current-image", "current-video"].includes(String(request.model).toLowerCase())) {
        const canonicalModel = String(request.model).toLowerCase().replace(/[^a-z0-9.]+/g, "");
        const models = {
          "nanobanana2.1": "Nano Banana 2.1",
          "nanobananapro": "Nano Banana Pro",
          "nanobanana2lite": "Nano Banana 2 Lite"
        };
        const name = models[canonicalModel];
        if (!name || request.mediaType === "Video") {
          const warning = `FLOW_MODEL_UNAVAILABLE: requested '${request.model}'; kept the model currently selected in Flow.`;
          this.lastConfigurationWarnings.push(warning);
          console.warn("[AI Workflow Studio] Flow model fallback", JSON.stringify({ requested: request.model, mediaType: request.mediaType }));
        } else {
          const modelButton = this.button(["Ch\u1ECDn nh\xF3m m\xF4 h\xECnh", "Select model family"]);
          modelButton.click();
          const item = await this.wait(
            () => this.buttons().find(
              (b) => b.getAttribute("role") === "menuitem" && text(b).replace("\u{1F34C}", "").trim() === name
            ),
            "model " + name
          );
          item.click();
          await this.wait(
            () => text(this.button(["Ch\u1ECDn nh\xF3m m\xF4 h\xECnh", "Select model family"])).includes(name) || this.composer().textContent?.includes(name),
            "model readback " + name
          );
        }
      }
      if (request.options?.thinkingLevel && request.options.thinkingLevel !== "current") {
        const levels = {
          Low: ["Th\u1EA5p", "Low"],
          Medium: ["Trung b\xECnh", "Medium"],
          High: ["Cao", "High"]
        };
        const level = levels[request.options.thinkingLevel];
        if (!level || request.mediaType === "Video") throw Error("CAPABILITY_UNAVAILABLE: invalid image thinking level");
        const levelRadio = this.buttons().find(
          (e) => e.getAttribute("role") === "radio" && level.some((name) => text(e).toLowerCase() === name.toLowerCase())
        );
        if (levelRadio) {
          await this.radio(level);
        } else {
          const pageText = (document.body?.innerText || document.body?.textContent || "").replace(/\s+/g, " ");
          const gated = /Cấp độ tư duy.{0,100}(Có trong các gói có tính phí|available on paid plans)/i.test(pageText);
          const warning = `FLOW_THINKING_LEVEL_UNAVAILABLE: requested ${request.options.thinkingLevel}; ${gated ? "Flow gates this control on the current account" : "Flow did not render a selectable control"}. Kept Flow current/default setting.`;
          this.lastConfigurationWarnings.push(warning);
          console.warn("[AI Workflow Studio] Optional Flow setting unavailable", JSON.stringify({ setting: "thinkingLevel", requested: request.options.thinkingLevel, gated }));
        }
      }
      if (request.duration && !["default", "current"].includes(request.duration)) {
        const wanted = parseInt(request.duration, 10);
        if (!Array.from(document.querySelectorAll("*")).some(
          (e) => e.children.length === 0 && new RegExp(`^(\u0110\u1ED9 d\xE0i|Length) ${wanted} (gi\xE2y|seconds)$`, "i").test(e.textContent?.trim() || "")
        )) {
          const warning = `FLOW_DURATION_UNAVAILABLE: requested ${request.duration}; kept Flow's current duration because the control is not available.`;
          this.lastConfigurationWarnings.push(warning);
          console.warn("[AI Workflow Studio] Flow duration fallback", JSON.stringify({ requested: request.duration }));
        }
      }
      const closeTrigger = this.button(["\u0110i\u1EC1u ki\u1EC7n k\xEDch ho\u1EA1t c\xE0i \u0111\u1EB7t", "Settings trigger"], this.composer());
      if (this.settingsPanelOpen()) closeTrigger.click();
      await this.wait(() => !this.settingsPanelOpen(), "settings close");
      return { model: "current", ratio: request.ratio, quantity: 1, warnings: [...this.lastConfigurationWarnings] };
    }
    static settingsPanelOpen() {
      const settingsTrigger = Array.from(
        document.querySelectorAll("flow-base-prompt-box button")
      ).find((button) => ["\u0111i\u1EC1u ki\u1EC7n k\xEDch ho\u1EA1t c\xE0i \u0111\u1EB7t", "settings trigger"].includes(text(button).toLowerCase()));
      const expanded = settingsTrigger?.getAttribute("aria-expanded");
      if (expanded === "true") return true;
      if (expanded === "false") return false;
      const panelIsVisible = Array.from(document.querySelectorAll("flow-prompt-box-settings")).some((panel) => {
        const style = window.getComputedStyle(panel);
        const rect = panel.getBoundingClientRect();
        return !panel.hidden && panel.getAttribute("aria-hidden") !== "true" && style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
      });
      if (panelIsVisible) return true;
      const radios = Array.from(document.querySelectorAll('[role="radio"]')).map((radio) => text(radio).toLowerCase());
      const hasMediaSetting = radios.some((label) => ["image", "h\xECnh \u1EA3nh", "video"].includes(label));
      const hasQuantitySetting = radios.some((label) => /^x1$/.test(label));
      return hasMediaSetting && hasQuantitySetting;
    }
    static images(root = this.composer()) {
      return Array.from(root.querySelectorAll("flow-image-ingredient-chip img"));
    }
    static assertFramesReady(request) {
      if (!request.frames) return;
      const slots = Array.from(this.composer().querySelectorAll(".frame-trigger"));
      for (const [key, index] of [
        ["firstFrame", 0],
        ["lastFrame", 1]
      ]) {
        if (!request.frames[key]) continue;
        const slot = slots[index];
        const image = slot?.querySelector("img");
        if (!slot || !image || !image.complete || image.naturalWidth <= 0 || slot.querySelector(".empty-chip,[role=alert],[aria-invalid=true],[aria-busy=true]")) {
          throw Error(
            `FLOW_FRAME_NOT_READY: ${key} was not attached successfully; inspect the Flow frame slot before retrying`
          );
        }
      }
    }
    static assertReferencesReady(request) {
      const requiredCount = Array.isArray(request?.refMedia) ? request.refMedia.length : 0;
      if (requiredCount === 0) return;
      const chips = this.images();
      if (chips.length < requiredCount) {
        throw Error(
          `FLOW_REFERENCE_NOT_ATTACHED: expected ${requiredCount} reference image(s) in composer, found ${chips.length}. Submission blocked.`
        );
      }
      for (const img of chips.slice(-requiredCount)) {
        const chip = img.closest("flow-image-ingredient-chip");
        if (!img.complete || img.naturalWidth <= 0 || chip?.querySelector("[role=alert],[aria-invalid=true],[aria-busy=true]") || chip?.getAttribute("aria-busy") === "true") {
          throw Error("FLOW_REFERENCE_NOT_ATTACHED: reference thumbnail is still loading or invalid in composer.");
        }
      }
    }
    /** A current-run receipt must still point to the same composer thumbnail. */
    static assertAttachedReceipts(request, attached) {
      const targets = request.frames ? [request.frames.firstFrame && ["first", 0], request.frames.lastFrame && ["last", 0]].filter(Boolean) : (request.refMedia || []).map((_, index) => ["reference", index]);
      for (const [slot, index] of targets) {
        const receipt = attached.find((item) => item.slot === slot && (item.index || 0) === index);
        const current = slot === "reference" ? this.images()[index] : this.composer().querySelectorAll(".frame-trigger")[slot === "first" ? 0 : 1]?.querySelector("img");
        if (!receipt?.src || !current?.src || canonicalizeFlowMediaUrl(receipt.src) !== canonicalizeFlowMediaUrl(current.src) || !this.attachmentReady(slot, index)) {
          throw Error(`FLOW_INPUT_IDENTITY_UNVERIFIED: ${slot} ${index + 1} is not the image attached for this run. Submission blocked.`);
        }
      }
    }
    /** Recheck the attachment count and loaded thumbnails before a guarded resend. */
    static assertTrackedInputsReady(referenceCount = 0, frames = { first: false, last: false }) {
      this.assertReferencesReady({ refMedia: Array.from({ length: Math.max(0, referenceCount) }, () => ({})) });
      if (frames.first || frames.last) {
        this.assertFramesReady({ frames: { firstFrame: frames.first ? {} : void 0, lastFrame: frames.last ? {} : void 0 } });
      }
    }
    /** Return whether a requested Flow attachment is present and fully loaded. */
    static attachmentReady(slot, index = 0) {
      const composer = this.composer();
      const image = slot === "reference" ? this.images(composer)[index] : composer.querySelectorAll(".frame-trigger")[slot === "first" ? 0 : 1]?.querySelector("img") || null;
      if (!image || !image.complete || image.naturalWidth <= 0) return false;
      const chip = image.closest("flow-image-ingredient-chip, .frame-trigger");
      return !chip?.querySelector("[role=alert],[aria-invalid=true],[aria-busy=true]") && chip?.getAttribute("aria-busy") !== "true";
    }
    /**
     * Attach all requested reference/frame inputs. If an attach action failed and
     * the corresponding slot is still empty, retry that attachment once. A slot
     * that already contains an invalid/loading image is reported instead of
     * attaching a duplicate.
     */
    static async attachInputs(request, upload) {
      const targets = request.frames ? [
        request.frames.firstFrame && { image: request.frames.firstFrame, slot: "first", index: 0 },
        request.frames.lastFrame && { image: request.frames.lastFrame, slot: "last", index: 0 }
      ].filter(Boolean) : (request.refMedia || []).map((image, index) => ({ image, slot: "reference", index }));
      const attached = [];
      const attachmentPresent = (slot, index) => {
        const composer = this.composer();
        return slot === "reference" ? this.images(composer).length > index : !!composer.querySelectorAll(".frame-trigger")[slot === "first" ? 0 : 1]?.querySelector("img");
      };
      for (const target of targets) {
        if (this.attachmentReady(target.slot, target.index)) continue;
        if (attachmentPresent(target.slot, target.index)) {
          throw Error(`FLOW_INPUT_PRESENT_BUT_INVALID: ${target.slot}${target.slot === "reference" ? ` ${target.index + 1}` : ""} exists in the composer but is not loaded; refusing to add a duplicate.`);
        }
        try {
          attached.push({ ...await this.attach(target.image, target.slot, upload), index: target.index });
        } catch (firstError) {
          if (/FLOW_UPLOAD_ACCEPTED_ASSET_NOT_INDEXED/.test(String(firstError?.message || firstError))) throw firstError;
          if (this.attachmentReady(target.slot, target.index)) continue;
          if (attachmentPresent(target.slot, target.index)) {
            throw Error(`FLOW_INPUT_PRESENT_BUT_INVALID: ${target.slot} was selected but did not finish loading (${firstError?.message || firstError}).`);
          }
          try {
            attached.push({ ...await this.attach(target.image, target.slot, upload), index: target.index });
          } catch (repairError) {
            if (this.attachmentReady(target.slot, target.index)) continue;
            throw Error(`FLOW_INPUT_REPAIR_FAILED: could not attach missing ${target.slot}${target.slot === "reference" ? ` ${target.index + 1}` : ""}; first attempt: ${firstError?.message || firstError}; repair attempt: ${repairError?.message || repairError}`);
          }
        }
        if (!this.attachmentReady(target.slot, target.index)) {
          throw Error(`FLOW_INPUT_NOT_VERIFIED: ${target.slot}${target.slot === "reference" ? ` ${target.index + 1}` : ""} is not ready after attachment.`);
        }
      }
      return attached;
    }
    static assetSearch() {
      return Array.from(
        document.querySelectorAll(
          'input[aria-label="T\xECm ki\u1EBFm th\xE0nh ph\u1EA7n"],input[aria-label="Search assets"]'
        )
      ).find(visible);
    }
    static assetPickerRoot(search = this.assetSearch()) {
      return search?.closest('.cdk-overlay-pane,[role="dialog"],mat-dialog-container') || document;
    }
    static assetFilterIsSelected(element) {
      return element.getAttribute("aria-selected") === "true" || element.getAttribute("aria-pressed") === "true" || element.getAttribute("aria-checked") === "true" || element.getAttribute("aria-current") === "true" || ["active", "selected", "checked"].includes(element.getAttribute("data-state") || "") || /(^|[\s_-])(active|selected|checked)([\s_-]|$)/i.test(String(element.className || ""));
    }
    static async selectImageAssetFilter() {
      const search = await this.wait(() => this.assetSearch(), "asset search before image upload");
      const root = this.assetPickerRoot(search);
      const controls = () => Array.from(root.querySelectorAll('button,[role="tab"],[role="button"],[role="menuitem"]')).filter(visible);
      const findImageFilter = () => controls().find((element) => {
        const title = element.querySelector(
          ".mat-mdc-list-item-title,.mdc-list-item__primary-text,.side-nav-list-item-title,[matlistitemtitle]"
        )?.textContent;
        const labels = [
          element.getAttribute("aria-label"),
          element.getAttribute("title"),
          element.querySelector(".toggle-text")?.textContent,
          title || element.textContent
        ].filter(Boolean).map((value) => String(value).trim().replace(/\s+/g, " ").toLowerCase());
        return labels.some((label) => ["h\xECnh \u1EA3nh", "images", "image"].includes(label));
      });
      const imageFilter = await this.wait(findImageFilter, "Flow image library filter");
      if (!this.assetFilterIsSelected(imageFilter)) imageFilter.click();
      const hasSelectionReadback = () => controls().some(
        (element) => ["aria-selected", "aria-pressed", "aria-checked", "aria-current", "data-state"].some(
          (name) => element.hasAttribute(name)
        ) || /(^|[\s_-])(active|selected|checked)([\s_-]|$)/i.test(String(element.className || ""))
      );
      await this.wait(
        () => {
          const current = findImageFilter();
          if (!current) return void 0;
          return !hasSelectionReadback() || this.assetFilterIsSelected(current) ? current : void 0;
        },
        "Flow image filter readback",
        5e3
      );
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    /**
     * Resolves the Flow project library asset name for a /asb/ URL by matching
     * normalized image URLs across current project tiles (src & currentSrc).
     */
    static findFlowLibraryName(url) {
      if (!isFlowAsbUrl(url)) return "";
      const target = canonicalizeFlowMediaUrl(url);
      if (!target) return "";
      const tiles = Array.from(document.querySelectorAll("flow-grid-tile-container"));
      const tileMatches = (tile, selector) => Array.from(tile.querySelectorAll(selector)).some((img) => {
        const candidates = [img.currentSrc, img.src, img.getAttribute("src")].filter(Boolean);
        return candidates.some((src) => canonicalizeFlowMediaUrl(src) === target);
      });
      const matchedTile = tiles.find((tile) => tileMatches(tile, "flow-image-tile img"));
      if (!matchedTile) return "";
      const label = usableFlowAssetName(matchedTile.getAttribute("aria-label") || "") || usableFlowAssetName(matchedTile.querySelector(".asset-title")?.textContent || "");
      return label;
    }
    static async openPicker(slot) {
      const composer = this.composer();
      if (slot === "reference") {
        const trigger = this.button(["Th\xEAm th\xE0nh ph\u1EA7n v\xE0o \xF4 nh\u1EADp c\xE2u l\u1EC7nh", "Add to prompt"], composer);
        if (trigger.getAttribute("aria-expanded") !== "true" || !this.assetSearch()) trigger.click();
      } else {
        const slots = Array.from(composer.querySelectorAll(".frame-trigger"));
        const trigger = slots[slot === "first" ? 0 : 1];
        if (!trigger) throw Error("FLOW_FRAME_SLOT_MISSING");
        const empty = trigger.querySelector("button.empty-chip");
        if (!empty) throw Error("FLOW_FRAME_ALREADY_OCCUPIED");
        empty.click();
      }
      await this.wait(() => this.assetSearch(), "asset picker");
    }
    /** Flow can reuse an existing library asset for identical uploaded pixels.
     * A filename prefix alone never establishes that the reused asset is ours. */
    static async matchesUploadedImage(image, option) {
      const thumbnail = option.querySelector("img");
      if (!image.base64 || !thumbnail?.src) return false;
      try {
        const original = new Image();
        original.src = `data:${image.mimeType};base64,${image.base64}`;
        await Promise.all([original.decode(), thumbnail.decode()]);
        const sample = (source) => {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 48;
          const context = canvas.getContext("2d", { willReadFrequently: true });
          if (!context) throw Error("FLOW_IMAGE_COMPARE_UNAVAILABLE");
          context.drawImage(source, 0, 0, 48, 48);
          return context.getImageData(0, 0, 48, 48).data;
        };
        const expected = sample(original);
        const actual = sample(thumbnail);
        let difference = 0;
        for (let i = 0; i < expected.length; i += 4) {
          difference += Math.abs(expected[i] - actual[i]);
          difference += Math.abs(expected[i + 1] - actual[i + 1]);
          difference += Math.abs(expected[i + 2] - actual[i + 2]);
        }
        return difference / (48 * 48 * 3) < 9;
      } catch {
        return false;
      }
    }
    static async attach(image, slot, upload) {
      const before = this.images().length;
      const beforeVideos = this.composer().querySelectorAll("flow-video-ingredient-chip").length;
      const flowLibraryName = !image.base64 ? this.findFlowLibraryName(image.url) : "";
      const reuploadAsb = !image.base64 && isFlowAsbUrl(image.url) && !flowLibraryName;
      const preResolvedName = flowLibraryName || usableFlowAssetName(image.existingName);
      const needsUpload = !!image.base64 || reuploadAsb || !!image.url && !isFlowAsbUrl(image.url) || !!image.blob;
      if (!needsUpload && !preResolvedName) {
        throw Error(
          "FLOW_REFERENCE_BYTES_MISSING: reference has only a filename. Pass its URL, image bytes, or a verified Flow library asset name before opening the picker."
        );
      }
      await this.openPicker(slot);
      await this.selectImageAssetFilter();
      const search = await this.wait(() => this.assetSearch(), "asset search");
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      const setSearch = (value) => {
        const currentSearch = this.assetSearch() || search;
        setter.call(currentSearch, value);
        currentSearch.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const stableId = String(image.id || "").replace(/[^a-z0-9_-]/gi, "_");
      const prefix = "ai-studio-" + stableId + "-";
      if (search.value) {
        setSearch("");
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      const uploaded = needsUpload ? await upload(image) : null;
      const expectedName = uploaded?.name || (needsUpload ? usableFlowAssetName(image.name) : preResolvedName);
      if (!expectedName) {
        throw Error(
          "FLOW_LIBRARY_ASSET_NOT_FOUND: generated Flow image is no longer in the open project library. Re-run the preceding image node first."
        );
      }
      const isReadyImageOption = (e) => {
        const label = (e.textContent || "").trim().replace(/\s+/g, " ");
        const kind = e.querySelector(".type-subtitle")?.textContent?.trim();
        return (!kind || ["H\xECnh \u1EA3nh", "Image"].includes(kind)) && !/Đang tải lên|Uploading/i.test(label) && !e.querySelector("[role=progressbar],mat-progress-spinner") && e.getAttribute("aria-disabled") !== "true" && e.getAttribute("aria-busy") !== "true";
      };
      const findExactOption = (name) => Array.from(document.querySelectorAll("[role=option]")).find((e) => {
        const label = (e.textContent || "").trim().replace(/\s+/g, " ");
        const title = e.querySelector(".asset-title")?.textContent?.trim();
        const correct = title !== void 0 ? title === name : label === name || label === name + " H\xECnh \u1EA3nh" || label === name + " Image";
        return correct && isReadyImageOption(e);
      });
      let option;
      if (needsUpload) {
        setSearch(expectedName);
        try {
          option = await this.waitAtInterval(
            () => findExactOption(expectedName),
            "uploaded image ready in project library: " + expectedName,
            1e3,
            15e3
          );
        } catch (exactSearchError) {
          if (!stableId || !image.base64) throw exactSearchError;
          setSearch(prefix);
          const checked = /* @__PURE__ */ new Set();
          const deadline = Date.now() + 3e4;
          let matched;
          while (Date.now() < deadline && !matched) {
            const candidates = Array.from(document.querySelectorAll("[role=option]")).filter((e) => {
              const title = e.querySelector(".asset-title")?.textContent?.trim() || "";
              return title.startsWith(prefix) && /\.(png|jpe?g|webp)$/i.test(title) && isReadyImageOption(e);
            });
            for (const candidate of candidates) {
              const title = candidate.querySelector(".asset-title")?.textContent?.trim() || "";
              if (checked.has(title)) continue;
              checked.add(title);
              if (await this.matchesUploadedImage(image, candidate)) {
                matched = candidate;
                break;
              }
            }
            if (!matched) await new Promise((resolve) => setTimeout(resolve, 1e3));
          }
          if (!matched) throw Error("FLOW_UPLOAD_IMAGE_NOT_VERIFIED: uploaded image was not found in the Flow library by name or matching pixels. Submission blocked.");
          option = matched;
        }
        const actualName = option.querySelector(".asset-title")?.textContent?.trim() || expectedName;
        if (actualName !== expectedName) {
          setSearch(actualName);
          option = await this.wait(
            () => findExactOption(actualName),
            "uploaded image search result " + actualName,
            2e4
          );
        }
      } else {
        setSearch(expectedName);
        option = await this.wait(
          () => findExactOption(expectedName),
          "existing image " + expectedName,
          2e4
        );
      }
      const selectedThumbnail = option.querySelector("img")?.currentSrc || option.querySelector("img")?.src || "";
      option.click();
      const attachedChip = () => {
        if (this.composer().querySelectorAll("flow-video-ingredient-chip").length > beforeVideos) {
          throw Error(
            "FLOW_WRONG_REFERENCE_TYPE: selected a video instead of the uploaded image; clear the Flow draft before retrying"
          );
        }
        const images = this.images();
        if (slot === "reference") return images.length > before && images.at(-1);
        return this.composer().querySelectorAll(".frame-trigger")[slot === "first" ? 0 : 1]?.querySelector("img");
      };
      const next = await this.wait(
        () => attachedChip() || this.buttons().find(
          (e) => !this.composer().contains(e) && ["Th\xEAm v\xE0o c\xE2u l\u1EC7nh", "Add to prompt"].includes(text(e)) && !e.disabled
        ),
        "asset selection"
      );
      if (next instanceof HTMLButtonElement) next.click();
      const chip = await this.wait(attachedChip, "reference attached");
      await this.wait(() => chip.complete && chip.naturalWidth > 0 && !chip.closest("[aria-busy=true]"), "reference loaded");
      if (isFlowAsbUrl(selectedThumbnail) && isFlowAsbUrl(chip.src) && canonicalizeFlowMediaUrl(selectedThumbnail) !== canonicalizeFlowMediaUrl(chip.src)) {
        throw Error("FLOW_INPUT_IDENTITY_UNVERIFIED: selected library thumbnail differs from the image attached to the composer.");
      }
      return {
        name: option.querySelector(".asset-title")?.textContent?.trim() || expectedName,
        slot,
        src: chip.src
      };
    }
    static async prepare(request, upload) {
      const composer = this.composer();
      const existingPrompt = (this.editor()?.innerText || "").trim().replace(/\s+/g, " ");
      const requestedPrompt = String(request.prompt || "").trim().replace(/\s+/g, " ");
      const existingImages = this.images().length;
      const requiredImages = Array.isArray(request.refMedia) ? request.refMedia.length : 0;
      const frameSlots = Array.from(composer.querySelectorAll(".frame-trigger"));
      const existingFirst = !!frameSlots[0]?.querySelector("img");
      const existingLast = !!frameSlots[1]?.querySelector("img");
      const occupied = !!(existingPrompt || existingImages || existingFirst || existingLast || composer.querySelector("flow-video-ingredient-chip"));
      if (occupied && (requiredImages > 0 || request.frames?.firstFrame || request.frames?.lastFrame || !requestedPrompt || existingPrompt !== requestedPrompt || !!composer.querySelector("flow-video-ingredient-chip") || existingImages > requiredImages || existingFirst && !request.frames?.firstFrame || existingLast && !request.frames?.lastFrame || request.frames && existingImages > 0)) {
        throw Error("FLOW_DRAFT_NOT_EMPTY: current Flow draft differs from this node; save or clear it before retrying");
      }
      await this.configure(request);
      const attached = await this.attachInputs(request, upload);
      this.assertAttachedReceipts(request, attached);
      return attached;
    }
  };

  // src/providers/flow/promptReadback.ts
  function normalizeFlowPrompt(text2) {
    return text2.replace(/\s+/gu, " ").trim();
  }
  function flowPromptMatches(actual, expected) {
    return expected.trim().length > 0 && normalizeFlowPrompt(actual) === normalizeFlowPrompt(expected);
  }

  // src/content/index.ts
  var currentHostname = typeof window !== "undefined" ? window.location?.hostname || "" : "localhost";
  console.log("[AI Workflow Studio] Content script initialized on:", currentHostname);
  function isMuseSendControlDisabled(control) {
    const button = control;
    return button.disabled === true || control.getAttribute("aria-disabled") === "true" || control.getAttribute("data-disabled") === "true" || control.getAttribute("data-state") === "disabled";
  }
  function isMuseSendControlVisible(control) {
    if (!control.isConnected || control.hidden || control.getAttribute("aria-hidden") === "true") return false;
    const style = window.getComputedStyle(control);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    const pageRect = document.documentElement.getBoundingClientRect();
    const hasLayout = pageRect.width > 0 && pageRect.height > 0;
    const rect = control.getBoundingClientRect();
    return !hasLayout || rect.width > 0 && rect.height > 0;
  }
  function findMuseSendControl(editor) {
    const roots = [];
    for (let parent = editor.parentElement, depth = 0; parent && depth < 10; parent = parent.parentElement, depth++) {
      roots.push(parent);
      if (parent.matches('form, [data-testid*="composer" i], [data-testid*="prompt-input" i]')) break;
    }
    const controlsIn = (root) => Array.from(root.querySelectorAll('button, [role="button"], input[type="submit"]')).filter(isMuseSendControlVisible);
    const labelOf = (control) => [
      control.getAttribute("aria-label"),
      control.getAttribute("title"),
      control.getAttribute("data-testid"),
      control.getAttribute("data-icon"),
      control.innerText,
      control.querySelector("svg")?.getAttribute("aria-label")
    ].filter(Boolean).join(" ").toLowerCase();
    const seen = /* @__PURE__ */ new Set();
    const nearControls = roots.flatMap(controlsIn).filter((control) => !seen.has(control) && !!seen.add(control));
    const hinted = nearControls.filter((control) => /send|submit|gửi|gởi/i.test(labelOf(control)));
    const readyHinted = hinted.find((control) => !isMuseSendControlDisabled(control));
    if (readyHinted) return readyHinted;
    if (hinted.length) return hinted[0];
    const submit = nearControls.filter((control) => control instanceof HTMLButtonElement && control.type === "submit");
    const readySubmit = submit.find((control) => !isMuseSendControlDisabled(control));
    if (readySubmit) return readySubmit;
    if (submit.length) return submit[0];
    for (const root of roots) {
      const controls = controlsIn(root);
      if (controls.length >= 2) {
        return controls.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0];
      }
    }
    return null;
  }
  async function waitForMuseSendControl(editor, timeoutMs = 15e3) {
    const deadline = Date.now() + timeoutMs;
    let sawControl = false;
    while (true) {
      const control = findMuseSendControl(editor);
      if (control) {
        sawControl = true;
        if (!isMuseSendControlDisabled(control)) return control;
      }
      if (Date.now() >= deadline) {
        throw Error(sawControl ? "MUSE_SEND_BUTTON_DISABLED_TIMEOUT" : "MUSE_SEND_BUTTON_NOT_FOUND");
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  var GoogleFlowDOMDriver = class _GoogleFlowDOMDriver {
    static getProjectId() {
      if (typeof window === "undefined") return null;
      const match = (window.location?.pathname || "").match(/\/project\/([a-zA-Z0-9_-]+)/);
      return match ? match[1] : null;
    }
    static findEditor() {
      if (typeof document === "undefined") return null;
      const slate = document.querySelector('flow-base-prompt-box [contenteditable="true"][role="textbox"],div[contenteditable="true"][data-slate-editor="true"]');
      if (slate) return slate;
      const textarea = document.querySelector('textarea[aria-label*="prompt" i], textarea[placeholder*="prompt" i]');
      if (textarea) return textarea;
      return null;
    }
    /**
     * Narrow generate button selector:
     * Strictly targets prompt submit controls without matching generic "tạo dự án" buttons.
     */
    static findSubmitButton() {
      if (typeof document === "undefined") return null;
      const composer = document.querySelector("flow-base-prompt-box");
      const liveCandidates = composer ? Array.from(composer.querySelectorAll("button")) : [];
      const isGenerate = (button) => button.classList.contains("generate-icon-button") || [button.getAttribute("aria-label"), button.title, button.innerText].some((value) => /^(generate|generate video|create|create video|tạo|tạo video|bắt đầu tạo)$/i.test((value || "").trim()));
      const hasLayout = document.documentElement.getClientRects().length > 0;
      const candidates = [...liveCandidates.filter(isGenerate), ...liveCandidates.filter((button) => button.type === "submit" && !isGenerate(button))];
      const rendered = candidates.filter((button) => !button.hidden && button.getAttribute("aria-hidden") !== "true" && (button.getClientRects().length > 0 || !hasLayout));
      const ready = rendered.find((button) => !button.disabled && button.getAttribute("aria-disabled") !== "true");
      const live = ready || rendered[0];
      if (live) return live;
      const explicit = document.querySelector('button[data-testid="generate-button"], button.df-submit-btn, button[data-testid*="prompt-submit"]');
      if (explicit) return explicit;
      const promptContainer = document.querySelector('[data-slate-editor="true"]')?.closest('form, div[class*="prompt"], div[class*="editor"]');
      if (promptContainer) {
        const btn = promptContainer.querySelector('button[type="submit"], button[aria-label*="Generate" i], button[aria-label*="Create" i]');
        if (btn) return btn;
      }
      const buttons = Array.from(document.querySelectorAll("button"));
      for (const b of buttons) {
        const label = (b.getAttribute("aria-label") || "").trim().toLowerCase();
        if (label === "generate" || label === "generate video" || label === "t\u1EA1o video") {
          return b;
        }
      }
      return null;
    }
    static async submitAndConfirm(button, tracker, activate) {
      if (!button.isConnected || button.disabled) throw Error("FLOW_GENERATE_NOT_READY");
      if (activate) await activate();
      else if (button.form && button.type === "submit") button.form.requestSubmit(button);
      else button.click();
      try {
        await FlowV2Driver.wait(() => {
          const newTiles = Array.from(document.querySelectorAll("flow-grid-tile-container")).filter((tile) => !tracker.baselineTiles.has(tile));
          const matches = newTiles.filter((tile) => flowPromptMatches(tile.textContent?.replace(/^play_circle/, "") || "", tracker.prompt));
          if (matches.length === 1) {
            tracker.tile = matches[0];
            tracker.submissionAck = "new_tile";
            return true;
          }
          if (matches.length > 1) return false;
          const fullPrompt = tracker.prompt.replace(/\s+/g, " ").trim();
          const embedded = fullPrompt ? newTiles.filter((tile) => (tile.textContent || "").replace(/\s+/g, " ").includes(fullPrompt)) : [];
          if (embedded.length === 1) {
            tracker.tile = embedded[0];
            tracker.submissionAck = "new_tile";
            return true;
          }
          const observable = newTiles.filter((tile) => tile.querySelector("flow-image-tile,flow-video-tile,video,img,[role=progressbar]") || /generating|đang tạo|creating/i.test(tile.textContent || ""));
          if (observable.length === 1) {
            tracker.tile = observable[0];
            tracker.submissionAck = "new_tile";
            return true;
          }
          const currentButton = _GoogleFlowDOMDriver.findSubmitButton();
          if (currentButton && (currentButton.disabled || currentButton.getAttribute("aria-disabled") === "true")) {
            tracker.submissionAck = "generate_disabled";
            return true;
          }
          return false;
        }, "submission acknowledgement (no automatic retry)", 2e4);
      } catch (error) {
        if (!/^FLOW_TIMEOUT: submission acknowledgement/.test(error?.message || "")) throw error;
        tracker.submissionAck = "unconfirmed";
        console.warn("[AI Workflow Studio] Generate click dispatched; waiting for Flow result polling", JSON.stringify({ error: error.message }));
      }
    }
    static async clearAndInsertPrompt(editor, text2) {
      if (!editor.isConnected) return false;
      editor.focus();
      if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
        editor.value = text2;
        editor.dispatchEvent(new Event("input", { bubbles: true }));
        editor.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }
      if (editor.isContentEditable || editor.getAttribute("contenteditable") === "true") {
        const selection = window.getSelection();
        if (!selection) return false;
        const range = document.createRange();
        range.selectNodeContents(editor);
        selection.removeAllRanges();
        selection.addRange(range);
        if (!document.execCommand("insertText", false, text2)) return false;
        editor.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      }
      return false;
    }
    static editorText(editor) {
      return editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement ? editor.value : editor.innerText;
    }
    /** Verify prompt readback and repair a missing/partial prompt once. */
    static async ensurePrompt(prompt) {
      const matches = () => {
        const live = _GoogleFlowDOMDriver.findEditor();
        return !!live && flowPromptMatches(_GoogleFlowDOMDriver.editorText(live), prompt);
      };
      if (matches()) return { repaired: false };
      let lastError = "prompt readback did not match";
      for (let attempt = 0; attempt < 2; attempt++) {
        const editor = await FlowV2Driver.wait(() => _GoogleFlowDOMDriver.findEditor(), "current prompt editor");
        if (!await _GoogleFlowDOMDriver.clearAndInsertPrompt(editor, prompt)) {
          lastError = "prompt editor rejected replacement";
          continue;
        }
        try {
          await FlowV2Driver.wait(matches, attempt === 0 ? "prompt readback" : "prompt readback after repair", 5e3);
          return { repaired: true };
        } catch (error) {
          lastError = error?.message || String(error);
        }
      }
      throw Error(`FLOW_PROMPT_REPAIR_FAILED: the full prompt is still missing or incomplete after one repair attempt (${lastError}).`);
    }
    static applySettings(settings) {
      if (typeof document === "undefined") throw new Error("DOM_UNAVAILABLE");
      for (const key of ["ratio", "duration"]) {
        const value = settings[key];
        if (!value) continue;
        const selected = Array.from(document.querySelectorAll("[data-" + key + "]")).some((el) => el.dataset[key] === value && (el.getAttribute("aria-selected") === "true" || el.getAttribute("aria-pressed") === "true"));
        if (!selected) throw new Error("CAPABILITY_UNAVAILABLE: cannot verify selected " + key + " from DOM");
      }
    }
    static verifyModelApplied(model) {
      if (!model || typeof document === "undefined") return false;
      return Array.from(document.querySelectorAll("[data-model]")).some((el) => el.dataset.model === model && (el.getAttribute("aria-selected") === "true" || el.getAttribute("aria-pressed") === "true"));
    }
    /**
     * Take snapshot of all media elements before submit
     */
    static snapshotMedia() {
      const urls = /* @__PURE__ */ new Set();
      if (typeof document === "undefined") return urls;
      for (const el of document.querySelectorAll("video, img")) {
        const src = el.getAttribute("src") || el.src;
        if (src && !src.startsWith("blob:") && src.length > 5) {
          urls.add(src);
        }
      }
      return urls;
    }
    /**
     * Check for error alerts or policy blocks on Flow page
     */
    static checkPageErrors() {
      if (typeof document === "undefined") return null;
      const errorEl = document.querySelector('[role="alert"], .error-toast, [data-testid="error-message"], div[class*="error-banner"]');
      if (errorEl && errorEl.textContent) {
        const txt = errorEl.textContent.trim();
        if (txt.length > 0 && !txt.toLowerCase().includes("dismiss")) {
          return txt;
        }
      }
      return null;
    }
    static findNewGenerationTile(tracker) {
      if (tracker.tile?.isConnected) return tracker.tile;
      const newTiles = Array.from(document.querySelectorAll("flow-grid-tile-container")).filter((tile) => !tracker.baselineTiles.has(tile));
      const normalize = (value) => value.replace(/^play_circle/, "").trim().toLowerCase().replace(/\s+/g, " ").replace(/[.…]+$/, "");
      const prompt = normalize(tracker.prompt);
      const promptMatches = prompt ? newTiles.filter((tile) => normalize(tile.textContent || "").includes(prompt)) : [];
      if (promptMatches.length === 1) return promptMatches[0];
      if (promptMatches.length > 1) return null;
      const observable = newTiles.filter((tile) => tile.querySelector("flow-image-tile,flow-video-tile,video,img,[role=progressbar]") || /generating|đang tạo|creating/i.test(tile.textContent || ""));
      if (observable.length === 1) return observable[0];
      const mediaFor = (tile) => tracker.mediaType === "Video" ? Array.from(tile.querySelectorAll("flow-video-tile img.thumbnail,flow-video-tile video")) : Array.from(tile.querySelectorAll("flow-image-tile img"));
      const changed = Array.from(document.querySelectorAll("flow-grid-tile-container")).filter(
        (tile) => mediaFor(tile).some((media) => {
          const src = media instanceof HTMLVideoElement ? media.currentSrc || media.src : media.src;
          return !!src && !tracker.baselineMedia?.has(src);
        })
      );
      return changed.length === 1 ? changed[0] : null;
    }
    /**
     * Find only media that appeared AFTER the pre-submit snapshot in generation areas
     */
    static findNewMediaOutput(beforeSnapshot, prompt = "", kind = "Image", tracker) {
      if (typeof document === "undefined") return null;
      let tile = tracker?.tile;
      if (!tile && tracker) {
        tile = this.findNewGenerationTile(tracker) || void 0;
        if (tile) tracker.tile = tile;
      }
      if (!tile) {
        const normalize = (v) => v.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.…]+$/, "");
        const candidates = Array.from(document.querySelectorAll("flow-grid-tile-container"));
        const matching = candidates.filter((candidate) => !tracker?.baselineTiles.has(candidate) && normalize(candidate.textContent || "").includes(normalize(prompt)) && prompt.trim().length > 0);
        if (matching.length !== 1) return null;
        tile = matching[0];
        if (tracker) tracker.tile = tile;
      }
      if (!tile.isConnected) return null;
      {
        const media = kind === "Video" ? Array.from(tile.querySelectorAll("video")) : Array.from(tile.querySelectorAll("flow-image-tile img"));
        for (const element of media) {
          const src = element instanceof HTMLVideoElement ? element.currentSrc || element.src : element.src;
          if (src && !src.startsWith("blob:") && !beforeSnapshot.has(src)) return { url: src, mimeType: kind === "Video" ? "video/mp4" : "image/png" };
        }
      }
      return null;
    }
  };
  var preSubmitSnapshots = /* @__PURE__ */ new Map();
  var requests = /* @__PURE__ */ new Map();
  var completedResults = /* @__PURE__ */ new Map();
  var pendingVideoExports = /* @__PURE__ */ new Map();
  var activeMuseTask = null;
  var activeFlowTask = null;
  function handleContentMessage(message, sender, sendResponse) {
    const { action, payload } = message || {};
    switch (action) {
      case "CHECK_STATUS": {
        const hostname = typeof window !== "undefined" ? window.location?.hostname || "" : "localhost";
        const href = typeof window !== "undefined" ? window.location?.href || "" : "";
        const hasSession = typeof document !== "undefined" ? document.cookie?.length > 0 : false;
        sendResponse({
          ready: true,
          hostname,
          url: href,
          hasSession,
          editorPresent: !!GoogleFlowDOMDriver.findEditor(),
          projectId: GoogleFlowDOMDriver.getProjectId(),
          hasActiveTask: activeFlowTask !== null,
          executionHandle: activeFlowTask || void 0
        });
        break;
      }
      case "SUBMIT_FLOW_PROMPT": {
        const hostname = typeof window !== "undefined" ? window.location?.hostname || "" : "flow.google.com";
        if (!hostname.includes("flow.google.com")) {
          sendResponse({ success: false, error: "NOT_FLOW_PAGE" });
          return true;
        }
        const currentProjectId = GoogleFlowDOMDriver.getProjectId() || "default_project";
        if (activeFlowTask?.projectId !== currentProjectId) activeFlowTask = null;
        if (activeFlowTask && completedResults.has(activeFlowTask.resultIdentifier)) activeFlowTask = null;
        if (activeFlowTask) {
          const prevSnap = preSubmitSnapshots.get(activeFlowTask.resultIdentifier);
          const prevTracked = requests.get(activeFlowTask.resultIdentifier);
          if (prevSnap && prevTracked) {
            if (!prevTracked.tile) prevTracked.tile = GoogleFlowDOMDriver.findNewGenerationTile(prevTracked) || void 0;
            const prevMedia = GoogleFlowDOMDriver.findNewMediaOutput(prevSnap, prevTracked.prompt, prevTracked.mediaType, prevTracked);
            if (prevMedia) {
              completedResults.set(activeFlowTask.resultIdentifier, {
                success: true,
                state: "completed",
                outputs: [{ id: `flow_${Date.now()}`, url: prevMedia.url, mimeType: prevMedia.mimeType }],
                handle: activeFlowTask
              });
              preSubmitSnapshots.delete(activeFlowTask.resultIdentifier);
              activeFlowTask = null;
            } else if (prevTracked.tile && /Không thành công|Couldn't generate|Generation failed/i.test(prevTracked.tile.textContent || "")) {
              activeFlowTask = null;
            }
          }
        }
        if (activeFlowTask) {
          sendResponse({
            success: false,
            state: "needs_reconciliation",
            errorCode: "FLOW_PROJECT_BUSY",
            error: `Flow task ${activeFlowTask.jobId}/${activeFlowTask.itemId} is still being tracked in this project. Poll/reconcile that task before submitting another.`,
            userActionPrompt: "Wait for the active Flow result, or reconcile the interrupted task before running again.",
            executionHandle: activeFlowTask
          });
          return true;
        }
        if (payload.quantity && payload.quantity > 1) {
          sendResponse({
            success: false,
            state: "failed",
            errorCode: "CAPABILITY_UNAVAILABLE",
            error: "Batch quantity > 1 per submit is unavailable on Google Flow web. Use queue batching instead."
          });
          return true;
        }
        const editor = GoogleFlowDOMDriver.findEditor();
        if (!editor) {
          sendResponse({
            success: false,
            state: "needs_user_action",
            error: "FLOW_EDITOR_NOT_FOUND",
            userActionPrompt: "Could not find Flow prompt input. Please make sure Google Flow project is open."
          });
          return true;
        }
        const pageErr = GoogleFlowDOMDriver.checkPageErrors();
        if (pageErr) {
          sendResponse({
            success: false,
            state: "needs_user_action",
            error: pageErr,
            userActionPrompt: `Google Flow Error: ${pageErr}`
          });
          return true;
        }
        if (currentProjectId === "default_project") {
          sendResponse({ success: false, state: "needs_user_action", error: "FLOW_PROJECT_REQUIRED" });
          return true;
        }
        const resultIdentifier = String(payload.resultIdentifier || "snap_" + payload.jobId + "_" + payload.itemId + "_" + Date.now());
        const handle = { tabId: payload.tabId, projectId: currentProjectId, jobId: payload.jobId, itemId: payload.itemId, resultIdentifier };
        activeFlowTask = { ...handle, startTime: Date.now() };
        (async () => {
          let submitted = false;
          let draftInputsVerified = false;
          try {
            const uploadCache = /* @__PURE__ */ new Map();
            const uploadOnce = async (file) => {
              const cacheKey = String(file.id || file.url || file.name || "");
              if (cacheKey && uploadCache.has(cacheKey)) return uploadCache.get(cacheKey);
              let uploadFile = file;
              if (!file.base64 && file.url?.startsWith("https://flow.google.com/asb/")) {
                const read = await chrome.runtime.sendMessage({ action: "FLOW_READ_ASB_IMAGE", payload: { url: file.url } });
                if (!read?.success || !read.result?.base64) throw Error(read?.error || "FLOW_REFERENCE_ASB_UNAVAILABLE");
                const mimeType = read.result.mimeType;
                const extension = mimeType === "image/jpeg" ? "jpg" : mimeType === "image/webp" ? "webp" : "png";
                uploadFile = { ...file, base64: read.result.base64, mimeType, name: `ai-studio-${String(file.id).replace(/[^a-z0-9_-]/gi, "_")}-${Date.now()}.${extension}` };
              }
              const response = await chrome.runtime.sendMessage({ action: "FLOW_ATTACH_FILE", payload: { file: uploadFile } });
              if (!response?.success) throw Error(response?.error || "FLOW_UPLOAD_FAILED");
              if (cacheKey) uploadCache.set(cacheKey, response.result);
              return response.result;
            };
            const attached = await FlowV2Driver.prepare(payload, uploadOnce);
            if (GoogleFlowDOMDriver.getProjectId() !== currentProjectId) throw Error("FLOW_PROJECT_CHANGED");
            let promptRepaired = (await GoogleFlowDOMDriver.ensurePrompt(payload.prompt)).repaired;
            const button = await FlowV2Driver.wait(() => {
              const b = GoogleFlowDOMDriver.findSubmitButton();
              return b && !b.disabled && b.getAttribute("aria-disabled") !== "true" && b;
            }, "generate enabled");
            const lateAttachments = await FlowV2Driver.attachInputs(payload, uploadOnce);
            attached.push(...lateAttachments);
            promptRepaired = (await GoogleFlowDOMDriver.ensurePrompt(payload.prompt)).repaired || promptRepaired;
            FlowV2Driver.assertFramesReady(payload);
            FlowV2Driver.assertReferencesReady(payload);
            FlowV2Driver.assertAttachedReceipts(payload, attached);
            const finalEditor = GoogleFlowDOMDriver.findEditor();
            if (!finalEditor || !flowPromptMatches(GoogleFlowDOMDriver.editorText(finalEditor), payload.prompt)) throw Error("FLOW_DRAFT_VERIFICATION_FAILED: prompt readback no longer matches after attachment verification.");
            draftInputsVerified = true;
            preSubmitSnapshots.set(resultIdentifier, GoogleFlowDOMDriver.snapshotMedia());
            const tracked = { prompt: payload.prompt, mediaType: payload.mediaType, createdAt: Date.now(), baselineTiles: new Set(document.querySelectorAll("flow-grid-tile-container")), baselineMedia: new Set(preSubmitSnapshots.get(resultIdentifier)), expectedReferenceCount: payload.frames ? 0 : (payload.refMedia || []).length, expectedFrames: { first: !!payload.frames?.firstFrame, last: !!payload.frames?.lastFrame }, inputsVerifiedAtSubmit: false, refMedia: payload.refMedia || [], frames: payload.frames };
            requests.set(resultIdentifier, tracked);
            tracked.inputsVerifiedAtSubmit = true;
            tracked.repairedPrompt = promptRepaired;
            tracked.repairedAttachmentCount = attached.length;
            if (payload.options?.prepareOnly) {
              activeFlowTask = null;
              sendResponse({ success: true, state: "needs_user_action", errorCode: "FLOW_PREPARED_NOT_SUBMITTED", userActionPrompt: "Inputs verified in Flow. Generation was not submitted.", attached, executionHandle: handle });
              return;
            }
            const verifiedButton = await FlowV2Driver.wait(() => {
              const b = GoogleFlowDOMDriver.findSubmitButton();
              return b && !b.disabled && b.getAttribute("aria-disabled") !== "true" && b;
            }, "generate enabled after input verification");
            await GoogleFlowDOMDriver.submitAndConfirm(verifiedButton, tracked, async () => {
              const reply = await chrome.runtime.sendMessage({ action: "FLOW_ACTIVATE_GENERATE", payload: { projectId: currentProjectId } });
              console.info("[AI Workflow Studio] Generate activation response", JSON.stringify({ success: reply?.success, error: reply?.error, resultIdentifier }));
              if (!reply?.success) throw Error(reply?.error || "FLOW_ACTIVATION_FAILED");
              submitted = true;
            });
            tracked.submissionAck ||= "unconfirmed";
            console.info("[AI Workflow Studio] New generation tile acknowledged", resultIdentifier);
            sendResponse({ success: true, state: "running", executionHandle: handle, attached });
          } catch (error) {
            const rawMsg = String(error?.message || error || "");
            const extracted = rawMsg.match(/\b([A-Z][A-Z0-9_]{3,})\b/)?.[1];
            const errorCode = submitted ? "FLOW_SUBMISSION_UNCERTAIN" : draftInputsVerified ? "FLOW_GENERATE_STUCK_AFTER_INPUTS_VERIFIED" : extracted || "FLOW_PREPARATION_FAILED";
            const contextTag = `[job=${payload.jobId} item=${payload.itemId}${payload.options?.nodeId ? ` node=${payload.options.nodeId}` : ""}]`;
            const msg = rawMsg.includes(payload.itemId) ? rawMsg : `${rawMsg} ${contextTag}`;
            console.warn("[AI Workflow Studio] Flow submission stopped", JSON.stringify({ submitted, errorCode, error: rawMsg, jobId: payload.jobId, itemId: payload.itemId, nodeId: payload.options?.nodeId, resultIdentifier }));
            if (!submitted) {
              activeFlowTask = null;
              preSubmitSnapshots.delete(resultIdentifier);
            }
            sendResponse({ success: false, state: submitted || draftInputsVerified ? "needs_reconciliation" : "needs_user_action", errorCode, error: draftInputsVerified ? `Flow image/frame and full prompt are present and verified, but the workflow stopped at the Generate control/dispatch step: ${msg}` : msg, executionHandle: handle, userActionPrompt: draftInputsVerified ? "Flow inputs are verified. Inspect the Generate button and current Flow composer state here; do not resend until reconciled." : "Inspect the Flow draft; no automatic retry." });
          }
        })();
        break;
      }
      case "POLL_FLOW_RESULT": {
        const handle = payload?.handle || payload;
        const resultIdentifier = handle?.resultIdentifier;
        const currentProjectId = GoogleFlowDOMDriver.getProjectId() || "default_project";
        if (handle?.projectId && handle.projectId !== currentProjectId) {
          if (activeFlowTask?.resultIdentifier === resultIdentifier) activeFlowTask = null;
          sendResponse({
            success: false,
            state: "needs_reconciliation",
            errorCode: "FLOW_PROJECT_CHANGED",
            error: `Active Flow project changed during execution (expected: '${handle.projectId}', current: '${currentProjectId}'). Cannot verify output safely.`,
            handle
          });
          return true;
        }
        const cached = completedResults.get(resultIdentifier);
        if (cached) {
          sendResponse(cached);
          return true;
        }
        const preparingTask = activeFlowTask;
        if (resultIdentifier && !preSubmitSnapshots.has(resultIdentifier) && preparingTask !== null && preparingTask.resultIdentifier === resultIdentifier && preparingTask.jobId === handle?.jobId && preparingTask.itemId === handle?.itemId) {
          sendResponse({ success: true, state: "running", executionHandle: handle });
          return true;
        }
        if (!resultIdentifier || !preSubmitSnapshots.has(resultIdentifier)) {
          sendResponse({
            success: false,
            state: "needs_reconciliation",
            errorCode: "FLOW_SNAPSHOT_LOST",
            error: `Pre-submit snapshot for handle '${resultIdentifier || "undefined"}' was not found. Cannot determine new media without risking old media match. Requires reconciliation.`,
            handle
          });
          return true;
        }
        const snapshot = preSubmitSnapshots.get(resultIdentifier);
        const errorMsg = GoogleFlowDOMDriver.checkPageErrors();
        if (errorMsg) {
          preSubmitSnapshots.delete(resultIdentifier);
          if (activeFlowTask?.itemId === handle.itemId) activeFlowTask = null;
          sendResponse({
            success: false,
            state: "failed",
            error: errorMsg,
            handle
          });
          return true;
        }
        const tracked = requests.get(resultIdentifier);
        if (tracked && !tracked.tile) tracked.tile = GoogleFlowDOMDriver.findNewGenerationTile(tracked) || void 0;
        const newMedia = GoogleFlowDOMDriver.findNewMediaOutput(snapshot, tracked?.prompt, tracked?.mediaType, tracked);
        if (tracked?.tile && /Không thành công|Couldn't generate|Generation failed/i.test(tracked.tile.textContent || "")) {
          activeFlowTask = null;
          sendResponse({ success: false, state: "failed", errorCode: "FLOW_GENERATION_FAILED", error: "Google Flow reported this generation failed. Inspect the tile before retrying.", executionHandle: handle });
          return true;
        }
        if (tracked?.mediaType === "Video" && tracked.tile && (handle.autoDownload || !newMedia && tracked.tile.querySelector("flow-video-tile img"))) {
          const thumbnail = tracked.tile.querySelector("flow-video-tile img.thumbnail");
          if (tracked.tile.querySelector("flow-pending-tile") || /\d+%/.test(tracked.tile.textContent || "") || !thumbnail?.complete || !thumbnail.naturalWidth) {
            sendResponse({ success: true, state: "running", executionHandle: handle });
            return true;
          }
          if (!handle.autoDownload) {
            sendResponse({ success: false, state: "needs_user_action", errorCode: "FLOW_VIDEO_MANUAL_EXPORT_REQUIRED", userActionPrompt: "Enable Auto download for DOM-rendered Flow videos or export the original manually.", executionHandle: handle });
            return true;
          }
          if (!pendingVideoExports.has(resultIdentifier)) {
            tracked.tile.setAttribute("data-aiws-export", resultIdentifier);
            const title = tracked.tile.getAttribute("aria-label") || "";
            const task = chrome.runtime.sendMessage({ action: "FLOW_EXPORT_VIDEO", payload: { token: resultIdentifier, title, projectId: handle.projectId } }).then((reply) => {
              console.info("[AI Workflow Studio] Export response", JSON.stringify({ resultIdentifier, success: reply?.success, error: reply?.error, bytes: reply?.receipt?.bytes, filename: reply?.receipt?.filename }));
              if (!reply?.success) throw Error(reply?.error || "FLOW_EXPORT_FAILED");
              const result = { success: true, state: "completed", outputs: [{ id: resultIdentifier, url: reply.receipt.url, mimeType: "video/mp4" }], downloadReceipt: reply.receipt, executionHandle: handle };
              completedResults.set(resultIdentifier, result);
              activeFlowTask = null;
              return result;
            }).catch((error) => {
              pendingVideoExports.delete(resultIdentifier);
              return { success: false, state: "needs_user_action", errorCode: "FLOW_EXPORT_FAILED", error: error.message, executionHandle: handle };
            });
            pendingVideoExports.set(resultIdentifier, task);
          }
          pendingVideoExports.get(resultIdentifier).then(sendResponse);
          return true;
        }
        if (newMedia) {
          preSubmitSnapshots.delete(resultIdentifier);
          if (activeFlowTask?.itemId === handle.itemId) activeFlowTask = null;
          const result = {
            success: true,
            state: "completed",
            outputs: [{ id: `flow_${Date.now()}`, url: newMedia.url, mimeType: newMedia.mimeType }],
            handle
          };
          completedResults.set(resultIdentifier, result);
          if (completedResults.size > 50) completedResults.delete(completedResults.keys().next().value);
          sendResponse(result);
        } else {
          const startedAt = tracked?.createdAt || (activeFlowTask?.itemId === handle.itemId ? activeFlowTask?.startTime : void 0);
          const elapsed = startedAt ? Date.now() - startedAt : 0;
          const hasNewTile = tracked ? Array.from(document.querySelectorAll("flow-grid-tile-container")).some((t) => !tracked.baselineTiles.has(t)) : false;
          const hasPendingUi = Boolean(
            tracked?.tile || hasNewTile || document.querySelector("flow-pending-tile") || document.querySelector('[role="progressbar"]')
          );
          const submitBtn = GoogleFlowDOMDriver.findSubmitButton();
          const submitIdle = Boolean(submitBtn && !submitBtn.disabled && submitBtn.getAttribute("aria-disabled") !== "true");
          const editor = GoogleFlowDOMDriver.findEditor();
          const draft = editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement ? editor.value : editor?.innerText || "";
          const sameDraft = !!tracked && !!editor && flowPromptMatches(draft, tracked.prompt);
          let inputsReadyNow = false;
          let inputRecheckError = "";
          if (tracked) {
            try {
              FlowV2Driver.assertTrackedInputsReady(tracked.expectedReferenceCount || 0, tracked.expectedFrames || { first: false, last: false });
              inputsReadyNow = true;
            } catch (error) {
              inputRecheckError = String(error?.message || error);
            }
          }
          if (elapsed > 3e4 && !hasPendingUi && submitIdle && tracked?.submissionAck === "unconfirmed" && (tracked.submissionRetryCount || 0) < 1) {
            tracked.submissionRetryCount = (tracked.submissionRetryCount || 0) + 1;
            console.warn("[AI Workflow Studio] Flow submission unconfirmed; repairing missing prompt/media before one guarded retry", JSON.stringify({ resultIdentifier, projectId: handle.projectId, elapsedMs: elapsed, referenceCount: tracked.expectedReferenceCount || 0, frames: tracked.expectedFrames }));
            void (async () => {
              try {
                const editorNow = GoogleFlowDOMDriver.findEditor();
                const currentDraft = editorNow ? GoogleFlowDOMDriver.editorText(editorNow) : "";
                if (!sameDraft) {
                  if (currentDraft.trim()) throw Error("FLOW_DRAFT_CHANGED_BY_USER: refusing to overwrite non-empty prompt text.");
                  await GoogleFlowDOMDriver.ensurePrompt(tracked.prompt);
                  const restoredEditor = GoogleFlowDOMDriver.findEditor();
                  if (!restoredEditor || !flowPromptMatches(GoogleFlowDOMDriver.editorText(restoredEditor), tracked.prompt)) throw Error("FLOW_PROMPT_REPAIR_FAILED: could not restore the original prompt.");
                }
                const uploadOnce = async (file) => {
                  let uploadFile = file;
                  if (!file.base64 && file.url?.startsWith("https://flow.google.com/asb/")) {
                    const read = await chrome.runtime.sendMessage({ action: "FLOW_READ_ASB_IMAGE", payload: { url: file.url } });
                    if (!read?.success || !read.result?.base64) throw Error(read?.error || "FLOW_REFERENCE_ASB_UNAVAILABLE");
                    const mimeType = read.result.mimeType;
                    const extension = mimeType === "image/jpeg" ? "jpg" : mimeType === "image/webp" ? "webp" : "png";
                    uploadFile = { ...file, base64: read.result.base64, mimeType, name: `ai-studio-${String(file.id).replace(/[^a-z0-9_-]/gi, "_")}-${Date.now()}.${extension}` };
                  }
                  const upload = await chrome.runtime.sendMessage({ action: "FLOW_ATTACH_FILE", payload: { file: uploadFile } });
                  if (!upload?.success) throw Error(upload?.error || "FLOW_UPLOAD_FAILED");
                  return upload.result;
                };
                await FlowV2Driver.attachInputs({ refMedia: tracked.refMedia || [], frames: tracked.frames }, uploadOnce);
                FlowV2Driver.assertFramesReady({ frames: tracked.frames });
                FlowV2Driver.assertReferencesReady({ refMedia: tracked.refMedia || [] });
                const repairedEditor = GoogleFlowDOMDriver.findEditor();
                if (!repairedEditor || !flowPromptMatches(GoogleFlowDOMDriver.editorText(repairedEditor), tracked.prompt)) throw Error("FLOW_DRAFT_VERIFICATION_FAILED: repaired prompt does not match the submitted prompt.");
                const retryButton = await FlowV2Driver.wait(() => {
                  const button = GoogleFlowDOMDriver.findSubmitButton();
                  return button && !button.disabled && button.getAttribute("aria-disabled") !== "true" && button;
                }, "Generate enabled after Flow input repair");
                await GoogleFlowDOMDriver.submitAndConfirm(retryButton, tracked, async () => {
                  const reply = await chrome.runtime.sendMessage({ action: "FLOW_ACTIVATE_GENERATE", payload: { projectId: handle.projectId } });
                  if (!reply?.success) throw Error(reply?.error || "FLOW_GENERATE_RETRY_FAILED");
                });
                tracked.createdAt = Date.now();
                sendResponse({ success: true, state: "running", stage: "submission_retry", message: "Flow had no submission acknowledgement; missing prompt/media were repaired and one guarded retry was sent.", executionHandle: handle });
              } catch (error) {
                sendResponse({ success: false, state: "needs_reconciliation", errorCode: "FLOW_SUBMISSION_REPAIR_FAILED", stage: "submit", error: `Flow did not acknowledge the first submission and the guarded prompt/media repair failed: ${error?.message || error}`, userActionPrompt: "Inspect the Flow composer and generated tiles. The workflow did not send another Generate action after the repair failed.", executionHandle: handle });
              }
            })();
            return true;
          }
          if (elapsed > 9e4 && !hasPendingUi && submitIdle) {
            const retried = (tracked?.submissionRetryCount || 0) > 0;
            const inputStateChanged = !!tracked?.inputsVerifiedAtSubmit && (!sameDraft || !inputsReadyNow);
            sendResponse({
              success: false,
              state: "needs_reconciliation",
              errorCode: tracked?.submissionAck === "new_tile" || tracked?.submissionAck === "generate_disabled" ? "FLOW_SUBMISSION_ACK_WITHOUT_RESULT" : retried ? "FLOW_SUBMISSION_NOT_OBSERVED_AFTER_RETRY" : inputStateChanged ? "FLOW_SUBMISSION_INPUTS_CHANGED_ON_RECHECK" : tracked?.inputsVerifiedAtSubmit ? "FLOW_GENERATE_STUCK_AFTER_INPUTS_VERIFIED" : "FLOW_SUBMISSION_NOT_OBSERVED",
              error: retried ? `Flow still shows the unchanged prompt and idle Generate button after one guarded retry; no generation tile/progress was observed after ${Math.round(elapsed / 1e3)}s for task ${handle.jobId}/${handle.itemId}.` : tracked?.submissionAck === "new_tile" || tracked?.submissionAck === "generate_disabled" ? `Flow acknowledged the Generate action, but the result tile/progress was not available for this handle after ${Math.round(elapsed / 1e3)}s. The prompt/media were not resent to avoid creating a duplicate task (${handle.jobId}/${handle.itemId}).` : inputStateChanged ? `The pre-submit inputs were verified, but the live recheck found ${!sameDraft ? "the prompt is no longer an exact match" : inputRecheckError || "a requested image/frame missing or not loaded"}. No automatic resend was made; inspect this Flow draft before reconciling task ${handle.jobId}/${handle.itemId}.` : tracked?.inputsVerifiedAtSubmit ? `Flow image/frame input(s) and full prompt were verified in the composer before Generate, but no generation tile/progress appeared after ${Math.round(elapsed / 1e3)}s for task ${handle.jobId}/${handle.itemId}. The task is stuck at Flow's Generate acknowledgement/dispatch stage; do not add duplicate inputs.` : `No active Flow generation tile or progress was observed after ${Math.round(elapsed / 1e3)}s for task ${handle.jobId}/${handle.itemId}.`,
              userActionPrompt: tracked?.submissionAck === "new_tile" || tracked?.submissionAck === "generate_disabled" ? "Flow showed signs that the original Generate action was accepted. Inspect the Flow project before retrying to avoid a duplicate." : inputStateChanged ? "Flow prompt or media changed after the pre-submit check. The workflow restores only blank/missing inputs when the original submission was unconfirmed. Inspect the Flow draft before another manual run." : tracked?.inputsVerifiedAtSubmit ? "The exact prompt and loaded image/frame inputs were rechecked. One guarded resend is attempted only after an unconfirmed submission; inspect the Flow tab before another manual run." : "Inspect the Flow tab to verify whether generation started before retrying.",
              executionHandle: handle,
              handle
            });
            return true;
          }
          sendResponse({
            success: true,
            state: "running",
            handle
          });
        }
        break;
      }
      case "SCAN_FLOW_MEDIA": {
        if (location.hostname !== "flow.google.com") {
          sendResponse({ success: false, error: "FLOW_PAGE_REQUIRED" });
          return true;
        }
        if (payload?.scanMore) window.scrollBy(0, window.innerHeight);
        const media = Array.from(document.querySelectorAll("flow-grid-tile-container")).flatMap((tile) => Array.from(tile.querySelectorAll("flow-image-tile img,flow-video-tile video")).map((el) => ({ url: el.src, name: tile.getAttribute("aria-label") || "Flow media", mimeType: el.tagName === "VIDEO" ? "video/mp4" : "image/png" }))).filter((m) => m.url?.startsWith("https://"));
        sendResponse({ success: true, media });
        return true;
      }
      case "READ_FLOW_MEDIA_BYTES": {
        if (location.hostname !== "flow.google.com") {
          sendResponse({ success: false, errorCode: "FLOW_PAGE_REQUIRED", error: "Open flow.google.com to read Flow asset bytes." });
          return true;
        }
        (async () => {
          try {
            const url = String(payload?.url || "");
            if (!url.startsWith("https://flow.google.com/")) {
              sendResponse({ success: false, errorCode: "FLOW_INVALID_MEDIA_URL", error: "Expected https://flow.google.com/ media URL." });
              return;
            }
            const resp = await fetch(url, { credentials: "include" });
            if (!resp.ok) {
              sendResponse({ success: false, errorCode: resp.status === 401 || resp.status === 403 ? "FLOW_REFERENCE_AUTH_REQUIRED" : "FLOW_REFERENCE_FETCH_FAILED", error: `Flow media HTTP ${resp.status}` });
              return;
            }
            const mime = (resp.headers.get("content-type") || "image/png").split(";")[0].trim().toLowerCase();
            if (!/^image\/(png|jpeg|webp)$/i.test(mime)) {
              sendResponse({ success: false, errorCode: "FLOW_REFERENCE_UNSUPPORTED_MIME", error: `Expected PNG/JPEG/WebP, got ${mime}` });
              return;
            }
            const buf = await resp.arrayBuffer();
            if (buf.byteLength === 0) {
              sendResponse({ success: false, errorCode: "FLOW_REFERENCE_EMPTY_RESPONSE", error: "Flow media returned 0 bytes." });
              return;
            }
            if (buf.byteLength > 20 * 1024 * 1024) {
              sendResponse({ success: false, errorCode: "FLOW_REFERENCE_TOO_LARGE", error: "Flow media exceeds 20MB limit." });
              return;
            }
            const bytes = new Uint8Array(buf);
            let binary = "";
            for (let i = 0; i < bytes.length; i += 32768) {
              binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
            }
            const ext = mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png";
            sendResponse({ success: true, base64: btoa(binary), mimeType: mime, bytes: buf.byteLength, name: `flow-ref-${payload?.refIndex || 1}.${ext}` });
          } catch (err) {
            sendResponse({ success: false, errorCode: "FLOW_REFERENCE_FETCH_FAILED", error: err?.message || String(err) });
          }
        })();
        return true;
      }
      case "CHECK_MUSE_STATUS": {
        const onMuse = /(^|\.)muse\.ai$/i.test(location.hostname);
        const isThreadPage = onMuse && /^\/thread(?:\/|$)/i.test(location.pathname);
        const login = Array.from(document.querySelectorAll("input")).some((e) => /email|phone|mobile/i.test([e.name, e.type, e.getAttribute("aria-label")].join(" "))) || /Đăng nhập hoặc tạo tài khoản|Log in or sign up/i.test(document.body.innerText);
        let editor = document.querySelector('textarea[aria-label*="Nh\u1EAFn tin" i], textarea[placeholder*="Nh\u1EAFn tin" i], textarea[aria-label*="Message" i], textarea[placeholder*="Message" i], [contenteditable="true"][role="textbox"], textarea');
        if (!onMuse) {
          sendResponse({ ready: false, authenticated: false, errorCode: "WRONG_PAGE", details: "Open https://muse.ai to use Muse." });
        } else if (login) {
          sendResponse({ ready: false, authenticated: false, errorCode: "NOT_SIGNED_IN", details: "Muse requires sign-in before running." });
        } else if (!isThreadPage) {
          sendResponse({ ready: false, authenticated: true, errorCode: "WRONG_PAGE", details: "Open https://muse.ai/thread/new to use Muse Spark 1.3." });
        } else if (!editor) {
          sendResponse({ ready: false, authenticated: true, errorCode: "COMPOSER_NOT_READY", details: "Muse composer is not ready on this page." });
        } else {
          sendResponse({ ready: true, authenticated: true, details: "Muse thread composer ready", executionHandle: activeMuseTask || void 0 });
        }
        return true;
      }
      case "SUBMIT_MUSE_PROMPT": {
        if (!/(^|\.)muse\.ai$/i.test(location.hostname)) {
          sendResponse({ success: false, state: "needs_user_action", errorCode: "MUSE_PAGE_REQUIRED", error: "Open https://muse.ai first." });
          return true;
        }
        if (!/^\/thread(?:\/|$)/i.test(location.pathname)) {
          sendResponse({ success: false, state: "needs_user_action", errorCode: "WRONG_PAGE", error: "Open https://muse.ai/thread/new before sending a Muse prompt." });
          return true;
        }
        if (activeMuseTask) {
          sendResponse({
            success: false,
            state: "needs_reconciliation",
            errorCode: "MUSE_PROJECT_BUSY",
            error: `Muse task ${activeMuseTask.jobId}/${activeMuseTask.itemId} is still active on this tab. Poll/reconcile it before submitting another.`,
            executionHandle: activeMuseTask
          });
          return true;
        }
        let editor = document.querySelector('textarea[aria-label*="Nh\u1EAFn tin" i], textarea[placeholder*="Nh\u1EAFn tin" i], textarea[aria-label*="Message" i], textarea[placeholder*="Message" i], [contenteditable="true"][role="textbox"], textarea');
        if (!editor) {
          sendResponse({ success: false, state: "needs_user_action", errorCode: "MUSE_COMPOSER_NOT_FOUND", error: "Muse prompt composer not found." });
          return true;
        }
        let museEditor = editor;
        const resultIdentifier = String(payload.resultIdentifier || `muse_${payload.jobId}_${payload.itemId}_${Date.now()}`);
        const beforeMedia = new Set(Array.from(document.querySelectorAll("video, img")).map((el) => el.currentSrc || el.src).filter(Boolean));
        preSubmitSnapshots.set(resultIdentifier, beforeMedia);
        requests.set(resultIdentifier, { prompt: payload.prompt || "", mediaType: payload.mediaType || "Video", createdAt: Date.now(), baselineTiles: /* @__PURE__ */ new Set(), baselineMedia: beforeMedia });
        const handle = { tabId: payload.tabId, jobId: payload.jobId, itemId: payload.itemId, resultIdentifier };
        activeMuseTask = { ...handle, startTime: Date.now() };
        (async () => {
          let submitted = false;
          let sendAttempted = false;
          try {
            const prompt = String(payload.prompt || "");
            const refs = Array.isArray(payload.refMedia) ? payload.refMedia : [];
            const queryEditor = () => document.querySelector('textarea[aria-label*="Nh\u1EAFn tin" i], textarea[placeholder*="Nh\u1EAFn tin" i], textarea[aria-label*="Message" i], textarea[placeholder*="Message" i], [contenteditable="true"][role="textbox"], textarea');
            const readEditor = () => {
              museEditor = queryEditor() || museEditor;
              return museEditor instanceof HTMLTextAreaElement || museEditor instanceof HTMLInputElement ? museEditor.value : museEditor.textContent || "";
            };
            const writePrompt = () => {
              museEditor = queryEditor() || museEditor;
              if (!museEditor.isConnected) throw Error("MUSE_COMPOSER_NOT_READY");
              museEditor.focus();
              if (museEditor instanceof HTMLTextAreaElement || museEditor instanceof HTMLInputElement) {
                const setter = Object.getOwnPropertyDescriptor(
                  museEditor instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
                  "value"
                )?.set;
                if (!setter) throw Error("MUSE_COMPOSER_SETTER_MISSING");
                setter.call(museEditor, prompt);
              } else {
                museEditor.textContent = prompt;
              }
              museEditor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: prompt }));
              museEditor.dispatchEvent(new Event("change", { bubbles: true }));
            };
            const mediaNames = refs.map((ref, i) => String(ref?.name || `ref-${i + 1}.png`));
            const composerRoot = () => {
              museEditor = queryEditor() || museEditor;
              const explicit = museEditor.closest('form, [data-testid*="composer" i], [data-testid*="prompt-input" i]');
              if (explicit) return explicit;
              let root = museEditor.parentElement || museEditor;
              for (let scope = root, depth = 0; scope && depth < 8; scope = scope.parentElement, depth++) {
                const hasSendControl = !!scope.querySelector('button, [role="button"], input[type="submit"]');
                const hasFileControl = !!scope.querySelector('input[type="file"]');
                const hasPreview = !!scope.querySelector('img[src^="blob:"], img[src^="data:image/"]');
                if (hasSendControl && (hasFileControl || hasPreview)) {
                  root = scope;
                  break;
                }
              }
              return root;
            };
            const initialPreviewSources = new Set(
              Array.from(composerRoot().querySelectorAll('img[src^="blob:"], img[src^="data:image/"]')).map((image) => image.currentSrc || image.src).filter(Boolean)
            );
            const getMuseFileInput = () => {
              const root = composerRoot();
              const scoped = root.querySelector('input[type="file"]');
              if (scoped) return scoped;
              const candidates = Array.from(document.querySelectorAll('input[type="file"]'));
              return candidates.find((input) => /image/i.test(input.accept)) || candidates.find((input) => input.files?.length) || candidates[0] || null;
            };
            const inputFilesMatch = () => {
              if (!refs.length) return true;
              const input = getMuseFileInput();
              const files = Array.from(input?.files || []);
              return files.length === refs.length && refs.every((ref, i) => {
                const expectedName = mediaNames[i];
                const expectedType = String(ref?.mimeType || "image/png").toLowerCase();
                const expectedSize = Math.floor(String(ref?.base64 || "").length * 3 / 4) - (String(ref?.base64 || "").endsWith("==") ? 2 : String(ref?.base64 || "").endsWith("=") ? 1 : 0);
                const file = files[i];
                return file.name === expectedName && file.type.toLowerCase() === expectedType && file.size === expectedSize;
              });
            };
            const visibleReferencePreviewsMatch = () => {
              if (!refs.length) return true;
              const root = composerRoot();
              const text2 = root.innerText || "";
              const previews = Array.from(root.querySelectorAll('img[src^="blob:"], img[src^="data:image/"]'));
              const previewNames = previews.flatMap((image) => [image.alt, image.title, image.getAttribute("aria-label") || ""]);
              if (mediaNames.every((name) => previewNames.includes(name))) return true;
              const added = previews.filter((image) => !initialPreviewSources.has(image.currentSrc || image.src));
              return mediaNames.every((name) => text2.includes(name)) || added.length >= refs.length;
            };
            const attachedRefs = () => inputFilesMatch() || visibleReferencePreviewsMatch();
            const waitForAttachedRefs = async (timeoutMs = 3e4) => {
              const startedAt = Date.now();
              const deadline = startedAt + timeoutMs;
              while (Date.now() < deadline) {
                if (visibleReferencePreviewsMatch()) return true;
                if (Date.now() - startedAt >= 5e3 && inputFilesMatch()) return true;
                await new Promise((r) => setTimeout(r, 500));
              }
              return attachedRefs();
            };
            const ensureReferenceMedia = async (force = false) => {
              if (!refs.length || !force && attachedRefs()) return;
              const fileInput = getMuseFileInput();
              if (!fileInput) throw Error("MUSE_FILE_INPUT_NOT_FOUND");
              const dt = new DataTransfer();
              for (let i = 0; i < refs.length; i++) {
                const ref = refs[i];
                if (!ref?.base64) throw Error(`MUSE_REFERENCE_BYTES_MISSING: ref ${i + 1}`);
                const bin = atob(ref.base64);
                const bytes = new Uint8Array(bin.length);
                for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
                dt.items.add(new File([bytes], mediaNames[i], { type: ref.mimeType || "image/png" }));
              }
              if (dt.files.length !== refs.length) {
                throw Error(`MUSE_REFERENCE_COUNT_MISMATCH: expected ${refs.length}, attached ${dt.files.length}`);
              }
              fileInput.files = dt.files;
              fileInput.dispatchEvent(new Event("input", { bubbles: true }));
              fileInput.dispatchEvent(new Event("change", { bubbles: true }));
              if (!await waitForAttachedRefs()) throw Error("MUSE_REFERENCE_ATTACH_READBACK_MISMATCH");
            };
            await ensureReferenceMedia(false);
            writePrompt();
            await new Promise((r) => setTimeout(r, 150));
            if (readEditor() !== prompt) throw Error("MUSE_PROMPT_READBACK_MISMATCH");
            const originalThread = location.pathname.match(/^\/thread\/([^/]+)/)?.[1];
            const chatNodes = () => Array.from(document.querySelectorAll(
              '[role="log"], [aria-label="Tin nh\u1EAFn chat"], [aria-label*="message" i], article'
            )).filter((node) => node !== editor);
            const promptOccurrences = () => prompt.length ? chatNodes().reduce((count, node) => {
              const text2 = node.innerText || node.textContent || "";
              const needle = prompt.slice(0, 120);
              let index = 0;
              let matches = 0;
              while ((index = text2.indexOf(needle, index)) !== -1) {
                matches++;
                index += needle.length;
              }
              return count + matches;
            }, 0) : 0;
            const baselinePromptCount = promptOccurrences();
            const accepted = () => {
              const thread = location.pathname.match(/^\/thread\/([^/]+)/)?.[1];
              if (thread && thread !== "new" && thread !== originalThread) return true;
              if (promptOccurrences() > baselinePromptCount) return true;
              return Array.from(composerRoot().querySelectorAll('button, [role="button"], input[type="submit"]')).some((control) => {
                const label = [control.getAttribute("aria-label"), control.getAttribute("title"), control.getAttribute("data-testid"), control.innerText].filter(Boolean).join(" ");
                return /stop|cancel|hủy|đang tạo|generating/i.test(label);
              });
            };
            const waitForAcceptance = async () => {
              const deadline = Date.now() + 25e3;
              while (Date.now() < deadline) {
                if (accepted()) return "accepted";
                const livePrompt2 = readEditor();
                if (livePrompt2 !== prompt && livePrompt2.trim()) return "ambiguous";
                await new Promise((r) => setTimeout(r, 200));
              }
              if (accepted()) return "accepted";
              const livePrompt = readEditor();
              if (livePrompt.trim() && livePrompt !== prompt) return "ambiguous";
              return "unchanged";
            };
            const sendCurrentDraft = async () => {
              const sendBtn = await waitForMuseSendControl(museEditor);
              if (!sendBtn.isConnected || isMuseSendControlDisabled(sendBtn)) throw Error("MUSE_SEND_BUTTON_NOT_READY");
              sendAttempted = true;
              sendBtn.click();
              return waitForAcceptance();
            };
            let sendState = await sendCurrentDraft();
            if (sendState === "ambiguous") {
              throw Error("MUSE_SUBMISSION_UNCERTAIN: Muse changed or consumed composer inputs without exposing a reliable task signal; refusing to resend and risk a duplicate.");
            }
            if (sendState === "unchanged") {
              if (accepted()) throw Error("MUSE_SUBMISSION_UNCERTAIN: Muse accepted the first request during recheck.");
              const livePrompt = readEditor();
              if (livePrompt.trim() && livePrompt !== prompt) throw Error("MUSE_SUBMISSION_UNCERTAIN: prompt changed after the first send; refusing a duplicate submission.");
              if (!livePrompt.trim()) {
                writePrompt();
                await new Promise((r) => setTimeout(r, 150));
              }
              await ensureReferenceMedia(false);
              if (readEditor() !== prompt || !await waitForAttachedRefs(5e3)) throw Error("MUSE_INPUT_REPAIR_FAILED: prompt or reference image was not restored.");
              if (accepted()) throw Error("MUSE_SUBMISSION_UNCERTAIN: Muse accepted the first request during input repair.");
              const retryControl = await waitForMuseSendControl(museEditor);
              if (!retryControl.isConnected || isMuseSendControlDisabled(retryControl)) throw Error("MUSE_SUBMISSION_UNCERTAIN: send control is no longer ready after first submit.");
              sendState = await sendCurrentDraft();
              if (sendState !== "accepted") throw Error("MUSE_SUBMIT_RETRY_NOT_ACCEPTED: one guarded retry was sent but Muse showed no acceptance signal; inspect the thread before another run.");
            }
            const threadId = location.pathname.match(/^\/thread\/([^/]+)/)?.[1];
            submitted = true;
            sendResponse({
              success: true,
              state: "running",
              executionHandle: threadId && threadId !== "new" ? { ...handle, threadId } : handle
            });
          } catch (err) {
            const uncertain = submitted || sendAttempted;
            if (!uncertain) {
              activeMuseTask = null;
              preSubmitSnapshots.delete(resultIdentifier);
              requests.delete(resultIdentifier);
            }
            sendResponse({
              success: false,
              state: uncertain ? "needs_reconciliation" : "needs_user_action",
              errorCode: uncertain ? String(err?.message || "").match(/\b(MUSE_[A-Z0-9_]+)\b/)?.[1] || "MUSE_SUBMISSION_UNCERTAIN" : String(err?.message || "").match(/\b([A-Z][A-Z0-9_]{3,})\b/)?.[1] || "MUSE_SUBMIT_FAILED",
              error: err?.message || String(err),
              executionHandle: uncertain ? handle : void 0
            });
          }
        })();
        return true;
      }
      case "POLL_MUSE_RESULT": {
        const handle = payload?.handle || payload;
        const resultIdentifier = handle?.resultIdentifier;
        const currentThreadMatch = location.pathname.match(/\/thread\/([a-zA-Z0-9_-]+)/);
        if (handle?.threadId && currentThreadMatch && currentThreadMatch[1] !== "new" && currentThreadMatch[1] !== handle.threadId) {
          sendResponse({
            success: false,
            state: "needs_reconciliation",
            errorCode: "MUSE_THREAD_CHANGED",
            error: `Muse tab navigated to thread '${currentThreadMatch[1]}' (expected '${handle.threadId}').`,
            executionHandle: handle
          });
          return true;
        }
        if (!resultIdentifier || !preSubmitSnapshots.has(resultIdentifier)) {
          sendResponse({ success: false, state: "needs_reconciliation", errorCode: "MUSE_SNAPSHOT_LOST", error: "Muse pre-submit snapshot missing." });
          return true;
        }
        const beforeMedia = preSubmitSnapshots.get(resultIdentifier);
        const tracked = requests.get(resultIdentifier);
        const requestedDurationSec = parseInt(String(handle?.duration || "10"), 10) || 10;
        const isUiOrAvatarVideo = (v) => {
          if (v.closest('[data-hatch-avatar-layer], header, nav, [aria-label*="avatar" i], [class*="avatar" i], [class*="mascot" i]')) return true;
          const meta = [v.className, v.getAttribute("aria-label"), v.getAttribute("title"), v.currentSrc || v.src].join(" ");
          if (/avatar|mascot|loading|spinner|idle|reviewing/i.test(meta)) return true;
          if (v.videoWidth > 0 && v.videoHeight > 0 && Math.max(v.videoWidth, v.videoHeight) < 128) return true;
          if (requestedDurationSec >= 8 && Number.isFinite(v.duration) && v.duration > 0 && v.duration < requestedDurationSec * 0.6) return true;
          return false;
        };
        const videos = Array.from(document.querySelectorAll("video")).filter((v) => !isUiOrAvatarVideo(v)).map((v) => v.currentSrc || v.src).filter((u) => u && !beforeMedia.has(u));
        const images = Array.from(document.querySelectorAll("img")).map((i) => i.currentSrc || i.src).filter((u) => u && !beforeMedia.has(u) && !/avatar|icon|logo/i.test(u));
        const foundUrl = videos[0] || (tracked?.mediaType === "Image" ? images[0] : void 0);
        if (foundUrl) {
          (async () => {
            let outputUrl = foundUrl;
            let mimeType = videos[0] ? "video/mp4" : "image/png";
            if (/^blob:/i.test(foundUrl)) {
              try {
                const resp = await fetch(foundUrl);
                if (!resp.ok) throw Error(`HTTP ${resp.status}`);
                const ct = (resp.headers.get("content-type") || mimeType).split(";")[0].trim();
                const buf = await resp.arrayBuffer();
                if (buf.byteLength === 0 || buf.byteLength > 60 * 1024 * 1024) {
                  throw Error(`Invalid blob size: ${buf.byteLength}`);
                }
                const bytes = new Uint8Array(buf);
                let binary = "";
                for (let i = 0; i < bytes.length; i += 32768) {
                  binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
                }
                mimeType = ct;
                outputUrl = `data:${mimeType};base64,${btoa(binary)}`;
              } catch (err) {
                sendResponse({
                  success: false,
                  state: "needs_reconciliation",
                  errorCode: "MUSE_BLOB_READ_FAILED",
                  error: `Failed to read Muse blob output: ${err?.message || err}`,
                  executionHandle: handle
                });
                return;
              }
            }
            preSubmitSnapshots.delete(resultIdentifier);
            if (activeMuseTask?.resultIdentifier === resultIdentifier) activeMuseTask = null;
            sendResponse({
              success: true,
              state: "completed",
              outputs: [{ id: resultIdentifier, url: outputUrl, mimeType }],
              executionHandle: handle
            });
          })();
          return true;
        }
        const elapsed = tracked?.createdAt ? Date.now() - tracked.createdAt : 0;
        const logRoot = document.querySelector('[role="log"]') || document.body;
        const logText = (logRoot?.innerText || logRoot.textContent || "") + "\n" + (document.body?.innerText || "");
        const stopTaskButton = Array.from(document.querySelectorAll("button")).find((button) => /stop task|dừng nhiệm vụ/i.test(button.getAttribute("aria-label") || ""));
        const activeTaskRow = stopTaskButton?.parentElement?.parentElement?.parentElement;
        const activeTaskButton = activeTaskRow?.querySelector('button[type="button"]');
        const activeTaskLines = (activeTaskButton?.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
        const activeTaskText = activeTaskLines.slice(1, -1).join(" ");
        const statusText = activeTaskText || logText;
        const museStage = /delivered\b.*video|đã giao.*video/i.test(statusText) ? "delivered" : /stitching|rendering.*video|đang ghép|đang kết xuất|building.*composite|compositing/i.test(statusText) ? "stitching" : /placing.*(?:crystal|pearl|bead|charm)|đặt.*(?:đá|ngọc|hạt)/i.test(statusText) ? "placing_details" : /checking|verifying|counting|analyzing|analysing|census|kiểm tra|đếm|phân tích/i.test(statusText) ? "checking_frames" : /building matched start|creating bare.nail starting frame|building.*anchor|mid.stage anchor|tạo.*(?:frame|khung)|chuẩn bị.*(?:frame|khung)/i.test(statusText) ? "preparing_frames" : /creating clip 2|clip 2|tạo clip 2/i.test(statusText) ? "generating_clip_2" : /creating clip 1|clip 1|tạo clip 1/i.test(statusText) ? "generating_clip_1" : /creating|generating|rendering|đang tạo|đang kết xuất/i.test(statusText) ? "generating" : activeTaskText ? "working" : "submitted";
        if (elapsed > 3e5 && museStage === "submitted") {
          sendResponse({ success: false, state: "needs_reconciliation", errorCode: "MUSE_SUBMISSION_NOT_OBSERVED", error: "Muse may still be running \u2014 no new media observed after 300s.", executionHandle: handle });
          return true;
        }
        const threadMatch = location.pathname.match(/\/thread\/([a-zA-Z0-9_-]+)/);
        const nextHandle = threadMatch ? { ...handle, threadId: threadMatch[1] } : handle;
        sendResponse({ success: true, state: "running", stage: museStage, executionHandle: nextHandle });
        return true;
      }
      case "SUBMIT_CHATGPT_PROMPT":
      case "SUBMIT_GROK_PROMPT":
      case "SUBMIT_GEMINI_PROMPT": {
        const host = typeof window !== "undefined" ? window.location?.hostname || "" : "web provider";
        sendResponse({
          success: false,
          state: "needs_user_action",
          errorCode: "WEB_AUTOMATION_NOT_SUPPORTED",
          error: `Web DOM automation for ${host} is not yet supported. Please configure an API Key in Extension Settings.`,
          userActionPrompt: "Configure your API Key in Settings to run this provider."
        });
        break;
      }
      default:
        sendResponse({ success: false, error: "UNKNOWN_CONTENT_ACTION" });
    }
    return true;
  }
  if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    const scope = globalThis;
    if (scope.__aiwsContentListener) chrome.runtime.onMessage.removeListener(scope.__aiwsContentListener);
    chrome.runtime.onMessage.addListener(handleContentMessage);
    scope.__aiwsContentListener = handleContentMessage;
  }
})();
