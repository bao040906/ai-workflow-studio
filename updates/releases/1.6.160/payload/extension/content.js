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
    // A Flow chip can be reused while its <img> is changed during project
    // navigation. Remember both the identity and the exact source that was
    // verified; identity alone must never certify a different thumbnail.
    static verifiedReferenceInputs = /* @__PURE__ */ new WeakMap();
    // Flow can recreate chip <img> elements while preserving the same attached
    // ASB media. Preserve a successful source-to-request verification across
    // that rerender so the final pre-submit check can recognize the same image.
    static verifiedReferenceSources = /* @__PURE__ */ new Map();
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
    static pause(ms = 700) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }
    /** Require the same live DOM result across a quiet interval on slower PCs. */
    static async waitStable(read, description, ms = 45e3) {
      let previous, since = 0;
      return this.wait(() => {
        const value = read();
        if (!value) {
          previous = void 0;
          since = 0;
          return false;
        }
        if (value !== previous) {
          previous = value;
          since = Date.now();
          return false;
        }
        return Date.now() - since >= 900 && value;
      }, description, ms);
    }
    static selected(e) {
      return e.getAttribute("aria-checked") === "true" || e.getAttribute("aria-selected") === "true" || e.getAttribute("aria-pressed") === "true" || e.getAttribute("data-state") === "checked";
    }
    /** Read the currently displayed Flow duration without depending on its DOM nesting. */
    static hasDurationReadback(seconds) {
      if (!Number.isFinite(seconds) || seconds <= 0) return false;
      const pageText = (document.body?.innerText || document.body?.textContent || "").replace(/\s+/g, " ").trim();
      return new RegExp(`(?:^|\\s)(?:\u0110\u1ED9 d\xE0i|Length)\\s+${seconds}\\s+(?:gi\xE2y|seconds)(?=\\s|$)`, "i").test(pageText);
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
      if (request.mediaType === "Video" && typeof request.options?.nodeId === "string" && request.options.nodeId.startsWith("a1_")) {
        console.info("[A1 Flow model trace] driver", JSON.stringify({
          mediaType: request.mediaType,
          model: typeof request.model === "string" ? request.model : null
        }));
      }
      const openTrigger = this.button(["\u0110i\u1EC1u ki\u1EC7n k\xEDch ho\u1EA1t c\xE0i \u0111\u1EB7t", "Settings trigger"], this.composer());
      if (!this.settingsPanelOpen()) openTrigger.click();
      await this.radio(request.mediaType === "Video" ? ["Video"] : ["H\xECnh \u1EA3nh", "Image"]);
      if (!this.settingsPanelOpen()) this.button(["\u0110i\u1EC1u ki\u1EC7n k\xEDch ho\u1EA1t c\xE0i \u0111\u1EB7t", "Settings trigger"], this.composer()).click();
      await this.wait(() => this.settingsPanelOpen(), "settings after media switch");
      if (request.mediaType === "Video") {
        await this.radio(request.frames ? ["Khung h\xECnh", "Frames"] : ["Th\xE0nh ph\u1EA7n", "Ingredients"]);
      }
      if (request.ratio) await this.ratio(request.ratio);
      await this.radio(["x1"]);
      if (request.model && !["current", "current-image", "current-video"].includes(request.model)) {
        const models = {
          "nano-banana-2.1": "Nano Banana 2.1",
          "nano-banana-pro": "Nano Banana Pro",
          "nano-banana-2-lite": "Nano Banana 2 Lite"
        };
        const name = models[request.model];
        if (!name || request.mediaType === "Video") throw Error("CAPABILITY_UNAVAILABLE: unsupported Flow model");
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
        if (!this.hasDurationReadback(wanted)) {
          throw Error("CAPABILITY_UNAVAILABLE: select duration in Flow or use Current");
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
    static referenceIdentity(image) {
      if (isFlowAsbUrl(image.url)) return `url:${canonicalizeFlowMediaUrl(image.url)}`;
      const name = usableFlowAssetName(image.existingName) || usableFlowAssetName(image.name);
      const id = String(image.id || "").trim();
      if (id && name) return `id:${id}|name:${name}`;
      if (name) return `name:${name}`;
      return id ? `id:${id}` : "";
    }
    static referenceMatches(image, chip) {
      const identity = this.referenceIdentity(image);
      const actualUrl = chip.currentSrc || chip.src || chip.getAttribute("src") || "";
      if (!isFlowAsbUrl(actualUrl)) return false;
      const actualSource = canonicalizeFlowMediaUrl(actualUrl);
      if (isFlowAsbUrl(image.url) && !image.base64) {
        if (canonicalizeFlowMediaUrl(image.url) === actualSource) return true;
        const verifiedIdentity2 = this.verifiedReferenceSources.get(actualSource);
        const verified2 = this.verifiedReferenceInputs.get(chip);
        return !!identity && (verifiedIdentity2 === identity || verified2?.identity === identity && verified2.source === actualSource);
      }
      const verifiedIdentity = this.verifiedReferenceSources.get(actualSource);
      if (verifiedIdentity) return verifiedIdentity === identity;
      const expectedName = usableFlowAssetName(image.existingName) || usableFlowAssetName(image.name);
      if (!expectedName) return false;
      const actualName = this.findFlowLibraryName(actualUrl);
      if (actualName) return actualName === expectedName;
      const verified = this.verifiedReferenceInputs.get(chip);
      return !!identity && verified?.identity === identity && verified.source === actualSource;
    }
    /** ASB may issue a different signed URL for the same image in ingredient chips. */
    static async sameImagePixels(expected, actual) {
      if (!isFlowAsbUrl(expected) || !isFlowAsbUrl(actual)) return false;
      try {
        const load = async (url) => {
          const response = await fetch(url, { credentials: "include" });
          if (!response.ok) throw Error("FLOW_REFERENCE_READ_FAILED");
          const blob = await response.blob();
          if (!blob.type.startsWith("image/") || blob.size > 10 * 1024 * 1024) throw Error("FLOW_REFERENCE_INVALID");
          return await createImageBitmap(blob);
        };
        const images = await Promise.all([load(expected), load(actual)]);
        try {
          if (Math.abs(images[0].width / images[0].height - images[1].width / images[1].height) > 0.01) return false;
          const pixels = images.map((image) => {
            const canvas = document.createElement("canvas");
            canvas.width = 64;
            canvas.height = 64;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(image, 0, 0, 64, 64);
            return ctx.getImageData(0, 0, 64, 64).data;
          });
          let difference = 0, large = 0;
          for (let i = 0; i < pixels[0].length; i++) {
            if (i % 4 === 3) continue;
            const delta = Math.abs(pixels[0][i] - pixels[1][i]);
            difference += delta;
            if (delta > 24) large++;
          }
          return difference / (64 * 64 * 3) < 5 && large / (64 * 64 * 3) < 0.02;
        } finally {
          images.forEach((image) => image.close());
        }
      } catch {
        return false;
      }
    }
    static referenceMismatch(image, index) {
      const expectedName = usableFlowAssetName(image.existingName) || usableFlowAssetName(image.name);
      return Error(
        `FLOW_REFERENCE_MISMATCH: Flow's reference ${index + 1} does not match the image requested by this node${expectedName ? ` (${expectedName})` : ""}. The generation was blocked to prevent using a stale or unverified image.`
      );
    }
    static frameMismatch(slot) {
      const label = slot === "first" ? "firstFrame" : "lastFrame";
      return Error(`FLOW_FRAME_MISMATCH: Flow's ${label} does not match the image requested by this node. The generation was blocked to prevent using a stale or unverified frame.`);
    }
    static async removeStaleReference(chipImage, index) {
      const chip = chipImage.closest("flow-image-ingredient-chip");
      if (!chip) throw Error(`FLOW_REFERENCE_MISMATCH: Flow's reference ${index + 1} cannot be safely replaced.`);
      const dismissIcon = Array.from(chip.querySelectorAll("mat-icon,[data-icon]")).find((element) => {
        const name = `${element.getAttribute("data-icon") || ""} ${element.textContent || ""}`.replace(/\s+/g, " ").trim().toLowerCase();
        return /^(cancel|close|clear|remove|delete|xóa|xoá)$/.test(name);
      });
      const hoverDismiss = dismissIcon?.closest('.hover-icon-overlay,[class*="hover-icon-overlay"]');
      const removeAction = Array.from(chip.querySelectorAll(
        'button,[role="button"],[mat-icon-button],[aria-label],[title],[data-tooltip]'
      )).find((control) => {
        const label = [
          control.getAttribute("aria-label"),
          control.getAttribute("title"),
          control.getAttribute("data-tooltip")
        ].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
        const className = typeof control.className === "string" ? control.className : "";
        return /remove|delete|clear|close|cancel|xóa|xoá|gỡ|loại bỏ/i.test(label) || /remove|delete|dismiss|clear/i.test(className);
      }) || hoverDismiss || dismissIcon;
      if (!removeAction) {
        throw Error(
          `FLOW_REFERENCE_MISMATCH: Flow's reference ${index + 1} is stale and this Flow version exposes no safe remove control. Clear that chip in Flow and retry; the wrong image was not submitted.`
        );
      }
      removeAction.click();
      await this.wait(() => !chip.isConnected || !chip.contains(chipImage), `remove stale Flow reference ${index + 1}`, 5e3);
    }
    static async removeStaleFrame(slot) {
      const frame = this.composer().querySelectorAll(".frame-trigger")[slot === "first" ? 0 : 1];
      if (!frame?.querySelector("img")) return;
      const remove = Array.from(frame.querySelectorAll('button,[role="button"]')).find((control) => /^(remove|delete|clear|close|cancel|remove (?:start|end|first|last) (?:image|frame)|xóa|xoá|gỡ)(?:\s|$)/i.test(
        [control.getAttribute("aria-label"), control.getAttribute("title"), control.textContent].filter(Boolean).join(" ").trim()
      ));
      if (!remove) throw this.frameMismatch(slot);
      remove.click();
      await this.wait(() => !this.composer().querySelectorAll(".frame-trigger")[slot === "first" ? 0 : 1]?.querySelector("img"), "remove incorrect " + slot + " frame", 1e4);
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
        const expected = request.frames[key];
        const hasExpectedIdentity = !!expected && typeof expected === "object" && !!(expected.url || expected.base64 || expected.name || expected.existingName || expected.id);
        if (hasExpectedIdentity && !this.referenceMatches(expected, image)) {
          throw this.frameMismatch(key === "firstFrame" ? "first" : "last");
        }
      }
    }
    static assertReferencesReady(request) {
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
        const chip = img.closest("flow-image-ingredient-chip");
        if (!img.complete || img.naturalWidth <= 0 || chip?.querySelector("[role=alert],[aria-invalid=true],[aria-busy=true]") || chip?.getAttribute("aria-busy") === "true") {
          throw Error("FLOW_REFERENCE_NOT_ATTACHED: reference thumbnail is still loading or invalid in composer.");
        }
        if (!this.referenceMatches(references[index], img)) throw this.referenceMismatch(references[index], index);
      }
    }
    /** Recheck the attachment count and loaded thumbnails before a guarded resend. */
    static assertTrackedInputsReady(referenceCount = 0, frames = { first: false, last: false }, references, frameInputs) {
      this.assertReferencesReady({
        refMedia: references || Array.from({ length: Math.max(0, referenceCount) }, () => ({}))
      });
      if (frames.first || frames.last) {
        this.assertFramesReady({ frames: frameInputs || { firstFrame: frames.first ? {} : void 0, lastFrame: frames.last ? {} : void 0 } });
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
    /** Reconcile each slot before retrying; keep verified inputs and uploads. */
    static async attachInputs(request, upload) {
      const targets = request.frames ? [
        request.frames.firstFrame && { image: request.frames.firstFrame, slot: "first", index: 0 },
        request.frames.lastFrame && { image: request.frames.lastFrame, slot: "last", index: 0 }
      ].filter(Boolean) : (request.refMedia || []).map((image, index) => ({ image, slot: "reference", index }));
      const attached = [];
      const uploads = /* @__PURE__ */ new Map();
      const uploadOnce = (image) => {
        let pending = uploads.get(image);
        if (!pending) {
          pending = Promise.resolve().then(() => upload(image));
          uploads.set(image, pending);
        }
        return pending;
      };
      const attachmentPresent = (slot, index) => {
        const composer = this.composer();
        return slot === "reference" ? this.images(composer).length > index : !!composer.querySelectorAll(".frame-trigger")[slot === "first" ? 0 : 1]?.querySelector("img");
      };
      for (const target of targets) {
        const readyMatchesRequest = () => {
          if (!this.attachmentReady(target.slot, target.index)) return false;
          const chip = target.slot === "reference" ? this.images(this.composer())[target.index] : this.composer().querySelectorAll(".frame-trigger")[target.slot === "first" ? 0 : 1]?.querySelector("img");
          return !!chip && this.referenceMatches(target.image, chip);
        };
        const removeUnverifiedReference = async () => {
          if (!this.attachmentReady(target.slot, target.index)) return;
          const chip = target.slot === "reference" ? this.images(this.composer())[target.index] : this.composer().querySelectorAll(".frame-trigger")[target.slot === "first" ? 0 : 1]?.querySelector("img");
          if (chip && !this.referenceMatches(target.image, chip)) {
            if (target.slot === "reference") await this.removeStaleReference(chip, target.index);
            else await this.removeStaleFrame(target.slot);
          }
        };
        if (this.attachmentReady(target.slot, target.index)) {
          if (readyMatchesRequest()) continue;
          await removeUnverifiedReference();
        }
        if (attachmentPresent(target.slot, target.index)) {
          await this.wait(() => this.attachmentReady(target.slot, target.index), "existing Flow input loading", 2e4);
          if (readyMatchesRequest()) continue;
          throw Error(`FLOW_INPUT_PRESENT_BUT_INVALID: ${target.slot}${target.slot === "reference" ? ` ${target.index + 1}` : ""} exists in the composer but is not loaded; refusing to add a duplicate.`);
        }
        let repaired = false;
        let lastError;
        for (let attempt = 0; attempt < 3; attempt++) {
          if (readyMatchesRequest()) {
            repaired = true;
            break;
          }
          try {
            attached.push(await this.attach(target.image, target.slot, uploadOnce));
            await this.wait(readyMatchesRequest, "verify attached Flow " + target.slot, 2e4);
            repaired = true;
            break;
          } catch (error) {
            lastError = error;
            let replacedWrongFrame = false;
            if (readyMatchesRequest()) {
              repaired = true;
              break;
            }
            if (attachmentPresent(target.slot, target.index)) {
              try {
                await this.wait(readyMatchesRequest, "Flow " + target.slot + " still loading", 2e4);
                repaired = true;
                break;
              } catch {
                if (target.slot === "reference" || !this.attachmentReady(target.slot, target.index)) throw error;
                await this.removeStaleFrame(target.slot);
                replacedWrongFrame = true;
              }
            }
            if (!replacedWrongFrame && !/FLOW_TIMEOUT|FLOW_UPLOAD_NOT_INDEXED|FLOW_UPLOAD_PICKER_NOT_READY/.test(String(error?.message || error))) throw error;
            if (attempt < 2) {
              console.warn("[AI Workflow Studio] Rechecking missing Flow input", { slot: target.slot, attempt: attempt + 1 });
              const search = this.assetSearch();
              if (search) {
                search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
                await this.wait(() => !this.assetSearch(), "close stale Flow asset picker", 5e3);
              }
              if (target.slot !== "reference") await this.pause(1e3 * (attempt + 1));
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
        document.querySelectorAll(
          'input[aria-label="T\xECm ki\u1EBFm th\xE0nh ph\u1EA7n"],input[aria-label="Search assets"]'
        )
      ).find(visible);
    }
    /** Flow's file input change event only starts the upload. Wait for the asset
     * to be indexed in the project library before querying the picker; otherwise
     * the picker can search too early and report a false "no assets found". */
    static uploadedLibraryAsset(name) {
      const candidates = Array.from(document.querySelectorAll(
        'flow-grid-tile-container,[role="option"],.asset-title'
      ));
      for (const candidate of candidates) {
        const titleElement = candidate.matches(".asset-title") ? candidate : candidate.querySelector(".asset-title");
        const candidateLabel = (candidate.textContent || "").trim().replace(/\s+/g, " ");
        const title = titleElement?.textContent?.trim() || (candidate.matches('[role="option"]') && [name, name + " H\xECnh \u1EA3nh", name + " Image"].includes(candidateLabel) ? name : void 0);
        const label = usableFlowAssetName(candidate.getAttribute("aria-label") || "");
        if (title !== name && label !== name) continue;
        const tile = titleElement?.closest('flow-grid-tile-container,[role="option"]') || candidate;
        const tileText = (tile.textContent || "").replace(/\\s+/g, " ");
        const committedImage = Array.from(tile.querySelectorAll("img")).some((img) => {
          const src = img.currentSrc || img.src || img.getAttribute("src") || "";
          return !!img.getAttribute("data-media-id") && isFlowAsbUrl(src);
        });
        if (!committedImage || /Đang tải lên|Uploading/i.test(tileText) || tile.querySelector('[role="progressbar"],mat-progress-spinner') || tile.getAttribute("aria-disabled") === "true" || tile.getAttribute("aria-busy") === "true") continue;
        return tile;
      }
      return void 0;
    }
    static flowLibraryAssetUrl(name) {
      const tile = this.uploadedLibraryAsset(name);
      if (!tile) return "";
      const image = Array.from(tile.querySelectorAll("flow-image-tile img,img")).find((candidate) => {
        const src2 = candidate.currentSrc || candidate.src || candidate.getAttribute("src") || "";
        return isFlowAsbUrl(src2);
      });
      const src = image?.currentSrc || image?.src || image?.getAttribute("src") || "";
      return isFlowAsbUrl(src) ? canonicalizeFlowMediaUrl(src) : "";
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
      const matchedTile = tiles.find((tile) => tileMatches(tile, "flow-image-tile img")) || tiles.find((tile) => tileMatches(tile, "img"));
      if (!matchedTile) return "";
      const label = usableFlowAssetName(matchedTile.getAttribute("aria-label") || "") || usableFlowAssetName(matchedTile.querySelector(".asset-title")?.textContent || "");
      return label;
    }
    static async openPicker(slot) {
      const previous = this.assetSearch();
      if (previous) {
        previous.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
        await this.wait(() => !this.assetSearch(), "previous frame picker closed", 1e4);
      }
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
      if (slot !== "reference") await this.pause(700);
    }
    static async attach(image, slot, upload) {
      const before = this.images().length;
      const beforeVideos = this.composer().querySelectorAll("flow-video-ingredient-chip").length;
      const flowLibraryName = !image.base64 ? this.findFlowLibraryName(image.url) : "";
      const reuploadAsb = !image.base64 && isFlowAsbUrl(image.url) && !flowLibraryName;
      const preResolvedName = flowLibraryName || usableFlowAssetName(image.existingName) || usableFlowAssetName(image.name);
      if (!image.base64 && !reuploadAsb && !preResolvedName) {
        throw Error(
          "FLOW_LIBRARY_ASSET_NOT_FOUND: generated Flow image is no longer in the open project library. Re-run the preceding image node first."
        );
      }
      await this.openPicker(slot);
      const uploaded = image.base64 || reuploadAsb ? await upload(image) : null;
      const expectedName = uploaded?.name || preResolvedName;
      if (!expectedName) {
        throw Error(
          "FLOW_LIBRARY_ASSET_NOT_FOUND: generated Flow image is no longer in the open project library. Re-run the preceding image node first."
        );
      }
      if (uploaded) {
        try {
          await this.wait(
            () => this.uploadedLibraryAsset(expectedName),
            "Flow upload indexed " + expectedName,
            6e4
          );
        } catch (error) {
          throw Error(
            `FLOW_UPLOAD_NOT_INDEXED: Flow did not show ${expectedName} in the project library after 60 seconds. Check the upload in Flow before retrying. (${error?.message || error})`
          );
        }
      }
      const currentSearch = this.assetSearch();
      if (!currentSearch) await this.openPicker(slot);
      const activeSearch = await this.wait(() => this.assetSearch(), "asset search after upload");
      const activeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      const searchByName = (value) => {
        activeSetter.call(activeSearch, value);
        activeSearch.dispatchEvent(new Event("input", { bubbles: true }));
      };
      searchByName(expectedName);
      const expectedSource = isFlowAsbUrl(image.url) && !image.base64 && !reuploadAsb ? canonicalizeFlowMediaUrl(image.url) : this.flowLibraryAssetUrl(expectedName);
      const optionSource = (option2) => {
        const urls = Array.from(option2.querySelectorAll("img")).flatMap((img) => [img.currentSrc, img.src, img.getAttribute("src")]).filter((value) => !!value);
        return urls.map((url) => isFlowAsbUrl(url) ? canonicalizeFlowMediaUrl(url) : "").find((url) => !!url) || "";
      };
      const exactOptions = (name) => Array.from(document.querySelectorAll("[role=option]")).filter((e) => {
        const label = (e.textContent || "").trim().replace(/\s+/g, " ");
        const title = e.querySelector(".asset-title")?.textContent?.trim();
        const kind = e.querySelector(".type-subtitle")?.textContent?.trim();
        const correct = title !== void 0 ? title === name && (!kind || ["H\xECnh \u1EA3nh", "Image"].includes(kind)) : label === name || label === name + " H\xECnh \u1EA3nh" || label === name + " Image";
        return correct && e.isConnected && !e.closest('[hidden],[aria-hidden="true"]') && getComputedStyle(e).display !== "none" && !/Đang tải lên|Uploading/i.test(label) && !e.querySelector("[role=progressbar],mat-progress-spinner") && e.getAttribute("aria-disabled") !== "true" && e.getAttribute("aria-busy") !== "true";
      });
      const findExactOption = (name) => {
        const matches = exactOptions(name);
        if (expectedSource) return matches.find((option2) => optionSource(option2) === expectedSource);
        if (matches.length <= 1) return matches[0];
        if (expectedSource) {
          return matches.find((option2) => optionSource(option2) === expectedSource);
        }
        return void 0;
      };
      const readExactOption = () => findExactOption(expectedName);
      const option = slot === "reference" ? await this.wait(readExactOption, "exact Flow image", 45e3) : await this.waitStable(readExactOption, "stable exact Flow frame image", 45e3);
      const selectedOptionSource = optionSource(option);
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
      let chip = await this.wait(attachedChip, "reference attached", 45e3);
      const readAttachedSource = () => {
        const live = attachedChip();
        if (!(live instanceof HTMLImageElement) || !live.complete || live.naturalWidth <= 0 || live.closest("[aria-busy=true]")) return false;
        chip = live;
        return live.currentSrc || live.src || false;
      };
      if (slot === "reference") {
        await this.wait(readAttachedSource, "attached image loaded after Flow rerender", 45e3);
      } else {
        await this.waitStable(readAttachedSource, "attached frame stable after Flow rerender", 45e3);
      }
      if (slot === "reference") {
        const actualSource = chip.currentSrc || chip.src || chip.getAttribute("src") || "";
        if (!isFlowAsbUrl(actualSource)) {
          throw Error(`FLOW_REFERENCE_MISMATCH: Flow did not expose a verifiable image source for ${expectedName}. Submission blocked.`);
        }
        const actualCanonicalSource = canonicalizeFlowMediaUrl(actualSource);
        const selectedLibraryName = this.findFlowLibraryName(actualSource);
        const pickerSourceMatchesRequest = !!expectedSource && selectedOptionSource === expectedSource;
        const actualNameConflicts = !!selectedLibraryName && selectedLibraryName !== expectedName;
        const sourceToVerify = expectedSource || selectedOptionSource;
        const exactImage = !!sourceToVerify && (actualCanonicalSource === sourceToVerify || await this.sameImagePixels(sourceToVerify, actualSource));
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
        const actualSource = chip.currentSrc || chip.src || chip.getAttribute("src") || "";
        if (!isFlowAsbUrl(actualSource)) throw this.frameMismatch(slot);
        const actualCanonicalSource = canonicalizeFlowMediaUrl(actualSource);
        const selectedLibraryName = this.findFlowLibraryName(actualSource);
        const pickerSourceMatchesRequest = !!expectedSource && selectedOptionSource === expectedSource;
        const actualNameConflicts = !!selectedLibraryName && selectedLibraryName !== expectedName;
        const sourceToVerify = expectedSource || selectedOptionSource;
        const exactImage = !!sourceToVerify && (actualCanonicalSource === sourceToVerify || await this.sameImagePixels(sourceToVerify, actualSource));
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
      if (occupied && (!requestedPrompt || !!existingPrompt && existingPrompt !== requestedPrompt || !!composer.querySelector("flow-video-ingredient-chip") || existingImages > requiredImages || existingFirst && !request.frames?.firstFrame || existingLast && !request.frames?.lastFrame || request.frames && existingImages > 0)) {
        throw Error("FLOW_DRAFT_NOT_EMPTY: current Flow draft differs from this node; save or clear it before retrying");
      }
      if (requestedPrompt && existingPrompt === requestedPrompt && !request.frames && requiredImages > 0 && existingImages === requiredImages) {
        const refs = this.images(composer);
        for (let index = refs.length - 1; index >= 0; index--) {
          if (this.attachmentReady("reference", index) && this.referenceMatches(request.refMedia[index], refs[index])) continue;
          await this.removeStaleReference(refs[index], index);
        }
      }
      await this.configure(request);
      const attached = await this.attachInputs(request, upload);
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

  // src/providers/flow/pacing.ts
  var FLOW_RATE_BACKOFF_MS = 15 * 60 * 1e3;
  var lane = Promise.resolve();
  function flowRestriction(text2) {
    if (/FLOW_VERIFICATION_REQUIRED|captcha|unusual (?:activity|traffic)|verify (?:you are|that you)|xác minh.*(?:người|robot)/i.test(text2)) return "FLOW_VERIFICATION_REQUIRED";
    if (/HTTP_429|\b429\b|too many requests|rate.?limit|resource.?exhausted|try again later|temporarily (?:blocked|unavailable)|quá nhiều yêu cầu|giới hạn.*(?:tạo|yêu cầu)|thử lại sau/i.test(text2)) return "FLOW_RATE_LIMITED";
  }

  // src/providers/museTracking.ts
  var museStopButton = (root = document) => Array.from(root.querySelectorAll("button")).find((b) => !b.disabled && /stop task|stop generating|dừng nhiệm vụ|dừng tạo/i.test([b.getAttribute("aria-label"), b.title, b.textContent].join(" ")));
  function museVideoUrls(root = document) {
    return Array.from(root.querySelectorAll("video")).filter((v) => {
      if (v.closest('[data-hatch-avatar-layer],header,nav,[class*="avatar" i],[class*="mascot" i]')) return false;
      return !/avatar|mascot|loading|spinner/i.test([v.getAttribute("aria-label"), v.src].join(" "));
    }).map((v) => v.currentSrc || v.src || v.querySelector("source")?.src || "").filter(Boolean);
  }
  function musePromptBoundary(prompt) {
    const tail = prompt.replace(/\s+/g, " ").trim().slice(-100);
    if (!tail) return;
    const root = document.querySelector('[role="log"],main') || document.body;
    let match;
    for (const el of Array.from(root.querySelectorAll("p,div,span,[data-message-id]"))) {
      if (el.closest('form,textarea,nav,aside,header,[contenteditable="true"]')) continue;
      if ((el.textContent || "").replace(/\s+/g, " ").includes(tail)) match = el;
    }
    return match;
  }
  function museOutputMedia(prompt, before, openPreview = false, beforeElements) {
    const boundary = musePromptBoundary(prompt);
    const afterPrompt = (el) => !!boundary && !!(boundary.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) && !el.contains(boundary);
    const eligible = (el) => !el.closest('form,nav,aside,header,[data-hatch-avatar-layer],[class*="avatar" i],[class*="mascot" i]');
    const urls = Array.from(document.querySelectorAll("video")).filter((v) => eligible(v) && !beforeElements?.has(v) && (!boundary || afterPrompt(v))).map((v) => v.currentSrc || v.src || v.querySelector("source")?.src || "").filter((url) => !!url && !before.has(url));
    for (const link of Array.from(document.querySelectorAll("a[href]"))) {
      if (eligible(link) && afterPrompt(link) && /^(https?:|blob:)/i.test(link.href) && (/\.(mp4|webm|mov)(?:[?#]|$)/i.test(link.href) || /^video\//i.test(link.type)) && !before.has(link.href)) urls.push(link.href);
    }
    if (urls.length || !openPreview || !boundary) return { urls: [...new Set(urls)], opened: false };
    for (const image of Array.from(document.querySelectorAll("img"))) {
      if (!eligible(image) || !afterPrompt(image) || before.has(image.currentSrc || image.src)) continue;
      let card = image.parentElement;
      for (let depth = 0; card && depth < 3; depth++, card = card.parentElement) {
        if (card.contains(boundary) || card === document.body || card.querySelectorAll("img").length !== 1) break;
        const label = [card.textContent, card.getAttribute("aria-label"), card.getAttribute("title")].join(" ");
        if (!/\b\d{1,2}:\d{2}\b/.test(label)) continue;
        const control = image.closest('button,[role="button"],a,[tabindex="0"]') || image;
        control.click();
        return { urls: [], opened: true };
      }
    }
    return { urls: [], opened: false };
  }
  function museMessageAccepted(before, after, prompt, editorValue, originalThread, currentThread) {
    if (currentThread && currentThread !== "new" && currentThread !== originalThread) return true;
    const norm = (s) => s.replace(/\s+/g, " ").trim();
    const needle = norm(prompt), old = norm(before), next = norm(after);
    const count = (s) => needle ? s.split(needle).length - 1 : 0;
    return !!needle && !norm(editorValue) && next !== old && count(next) > count(old);
  }
  function bindMuseThread(expected, current, prompt, body) {
    if (expected && expected !== "new") {
      if (current !== expected) throw Error("MUSE_THREAD_CHANGED");
      return expected;
    }
    if (!current || current === "new") return void 0;
    const normalize = (s) => s.replace(/\s+/g, " ").trim();
    const prefix = normalize(prompt).slice(0, 120);
    if (!prefix || !normalize(body).includes(prefix)) throw Error("MUSE_THREAD_UNVERIFIED");
    return current;
  }
  function museActivity(prompt, root = document) {
    const stop = museStopButton(root);
    const row = stop?.closest('[data-task-id],[role="listitem"],.group\\/stacked-row') || stop?.parentElement?.parentElement?.parentElement;
    const taskText = row?.innerText || row?.textContent || "";
    const log = root.querySelector('[role="log"], [aria-label="Tin nh\u1EAFn chat"]');
    const all = (log?.innerText || log?.textContent || root.body?.innerText || root.body?.textContent || "").replace(/\s+/g, " ");
    const prefix = prompt.replace(/\s+/g, " ").trim().slice(0, 120), at = prefix ? all.lastIndexOf(prefix) : -1;
    const reply = at >= 0 ? all.slice(at + prefix.length + Math.max(0, prompt.replace(/\s+/g, " ").trim().length - prefix.length)) : "";
    const status = stop ? taskText : reply;
    const terminal = !stop && /task (?:was )?(?:cancelled|canceled)|generation (?:was )?(?:cancelled|canceled)|đã hủy (?:nhiệm vụ|tạo video)/i.test(status) ? "cancelled" : !stop && /generation failed|task failed|tạo video thất bại/i.test(status) ? "failed" : void 0;
    const stage = /rendering|stitching|composit|đang ghép|đang kết xuất/i.test(status) ? "stitching" : /placing|đặt.*(?:đá|ngọc|hạt)/i.test(status) ? "placing_details" : /checking|verifying|analy[sz]ing|kiểm tra|phân tích/i.test(status) ? "checking_frames" : /creating|generating|đang tạo/i.test(status) ? "generating" : /delivered|here.s.*video|đã tạo|đã giao/i.test(status) ? "delivered" : stop ? "working" : "submitted";
    return { running: !!stop, stage, terminal };
  }

  // src/content/index.ts
  var currentHostname = typeof window !== "undefined" ? window.location?.hostname || "" : "localhost";
  console.log("[AI Workflow Studio] Content script initialized on:", currentHostname);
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
      if (tracker.inputsVerifiedAtSubmit) {
        const editor = _GoogleFlowDOMDriver.findEditor();
        if (!editor || !flowPromptMatches(_GoogleFlowDOMDriver.editorText(editor), tracker.prompt)) throw Error("FLOW_PROMPT_NOT_VERIFIED: prompt changed before Generate");
        FlowV2Driver.assertTrackedInputsReady(tracker.expectedReferenceCount || 0, tracker.expectedFrames || { first: false, last: false }, tracker.refMedia || [], tracker.frames);
      }
      if (activate) await activate();
      else if (button.form && button.type === "submit") button.form.requestSubmit(button);
      else button.click();
      try {
        await FlowV2Driver.wait(() => {
          const correlatedTile = _GoogleFlowDOMDriver.findNewGenerationTile(tracker);
          if (correlatedTile) {
            tracker.tile = correlatedTile;
            tracker.submissionAck = "new_tile";
            return true;
          }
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
          const editor = _GoogleFlowDOMDriver.findEditor();
          if (editor && !_GoogleFlowDOMDriver.editorText(editor).trim()) {
            tracker.submissionAck = "prompt_consumed";
            return true;
          }
          const currentButton = _GoogleFlowDOMDriver.findSubmitButton();
          if (currentButton && (currentButton.disabled || currentButton.getAttribute("aria-disabled") === "true")) {
            tracker.submissionAck = "generate_disabled";
            return true;
          }
          return false;
        }, "submission acknowledgement", 3e3);
      } catch (error) {
        if (!activate || !/^FLOW_TIMEOUT: submission acknowledgement/.test(error?.message || "")) throw error;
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
          const restriction = flowRestriction(txt);
          return restriction ? restriction + ": " + txt : txt;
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
        }) || tracker.baselineTileState?.has(tile) && tracker.baselineTileState.get(tile) !== this.tileSignature(tile, tracker.mediaType)
      );
      return changed.length === 1 ? changed[0] : null;
    }
    static tileSignature(tile, kind) {
      const media = kind === "Video" ? Array.from(tile.querySelectorAll("flow-video-tile img.thumbnail,flow-video-tile video")) : Array.from(tile.querySelectorAll("flow-image-tile img"));
      const urls = media.map((element) => element instanceof HTMLVideoElement ? element.currentSrc || element.src : element.src).filter(Boolean).join("|");
      return `${(tile.textContent || "").replace(/\s+/g, " ").trim().toLowerCase()}::${urls}`;
    }
    static hasTileEvidence(tracker) {
      return Array.from(document.querySelectorAll("flow-grid-tile-container")).some(
        (tile) => !tracker.baselineTiles.has(tile) || tracker.baselineTileState?.has(tile) && tracker.baselineTileState.get(tile) !== this.tileSignature(tile, tracker.mediaType)
      );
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
          const oldAsset = src && Array.from(beforeSnapshot).some((before) => canonicalizeFlowMediaUrl(before) === canonicalizeFlowMediaUrl(src));
          if (src && !src.startsWith("blob:") && !oldAsset) return { url: src, mimeType: kind === "Video" ? "video/mp4" : "image/png" };
        }
      }
      return null;
    }
  };
  var preSubmitSnapshots = /* @__PURE__ */ new Map();
  var requests = /* @__PURE__ */ new Map();
  var museOpenedPreviews = /* @__PURE__ */ new Set();
  var completedResults = /* @__PURE__ */ new Map();
  var pendingVideoExports = /* @__PURE__ */ new Map();
  var checkpointKey = "aiws-flow-requests-v1";
  function checkpointFlowRequests() {
    try {
      const entries = Array.from(requests, ([id, t]) => {
        t.baselineTiles.forEach((el) => el.setAttribute("data-aiws-baseline", id));
        t.tile?.setAttribute("data-aiws-result", id);
        return [id, { ...t, baselineTiles: void 0, tile: void 0, baselineTileState: Array.from(t.baselineTileState || [], ([el, sig]) => [Array.from(t.baselineTiles).indexOf(el), sig]), baselineMedia: Array.from(t.baselineMedia || []), snapshot: Array.from(preSubmitSnapshots.get(id) || []) }];
      });
      sessionStorage.setItem(checkpointKey, JSON.stringify({ documentId: performance.timeOrigin, entries, completed: Array.from(completedResults) }));
    } catch {
    }
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem(checkpointKey) || "null");
    if (saved?.documentId === performance.timeOrigin) {
      for (const [id, t] of saved.entries || []) {
        const baseline = Array.from(document.querySelectorAll("[data-aiws-baseline]")).filter((el) => el.getAttribute("data-aiws-baseline") === id);
        const tile = Array.from(document.querySelectorAll("[data-aiws-result]")).find((el) => el.getAttribute("data-aiws-result") === id);
        requests.set(id, { ...t, tile, baselineTiles: new Set(baseline), baselineTileState: new Map((t.baselineTileState || []).filter(([i]) => baseline[i]).map(([i, sig]) => [baseline[i], sig])), baselineMedia: new Set(t.baselineMedia) });
        preSubmitSnapshots.set(id, new Set(t.snapshot));
      }
      for (const [id, result] of saved.completed || []) completedResults.set(id, result);
    }
  } catch {
  }
  var activeMuseTask = null;
  function refreshMuseTask() {
    if (!activeMuseTask || museStopButton()) return;
    const baseline = preSubmitSnapshots.get(activeMuseTask.resultIdentifier);
    const tracked = requests.get(activeMuseTask.resultIdentifier);
    if (baseline && museVideoUrls().some((url) => !baseline.has(url)) || tracked && museActivity(tracked.prompt).terminal) activeMuseTask = null;
  }
  var activeFlowTask = null;
  function handleContentMessage(message, sender, sendResponse) {
    const { action, payload } = message || {};
    switch (action) {
      case "EXPORT_FLOW_PRODUCT_1080": {
        const handle = payload?.executionHandle;
        if (!sender?.id || sender.id !== chrome.runtime.id || !sender.tab?.id || !Number.isInteger(handle?.tabId) || handle.tabId !== sender.tab.id || !/^snap_[\w-]+$/.test(String(handle?.resultIdentifier || "")) || GoogleFlowDOMDriver.getProjectId() !== handle.projectId) {
          sendResponse({ success: false, errorCode: "FLOW_EXPORT_INVALID_TARGET" });
          return false;
        }
        const token = String(handle.resultIdentifier);
        const tracked = requests.get(token);
        const tile = tracked?.tile || Array.from(document.querySelectorAll("flow-grid-tile-container")).find((element) => element.getAttribute("data-aiws-export") === token);
        const thumbnail = tile?.querySelector("flow-video-tile img.thumbnail");
        if (!tile || tile.querySelector("flow-pending-tile") || !thumbnail?.complete || !thumbnail.naturalWidth || /\d+%/.test(tile.textContent || "")) {
          sendResponse({ success: false, errorCode: "FLOW_VIDEO_NOT_READY" });
          return false;
        }
        tile.setAttribute("data-aiws-export", token);
        const title = tile.getAttribute("aria-label") || String(payload?.sku || "approved-video");
        chrome.runtime.sendMessage({ action: "FLOW_EXPORT_VIDEO", payload: { token, title, projectId: handle.projectId } }, (response) => {
          const runtimeError = chrome.runtime.lastError;
          if (runtimeError) sendResponse({ success: false, errorCode: "FLOW_EXPORT_BRIDGE_FAILED", error: runtimeError.message });
          else sendResponse(response?.success ? { success: true, receipt: response.receipt } : {
            success: false,
            errorCode: String(response?.error || "FLOW_EXPORT_FAILED")
          });
        });
        return true;
      }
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
        const resultIdentifier = "snap_" + payload.jobId + "_" + payload.itemId + "_" + Date.now();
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
            const finalEditor = GoogleFlowDOMDriver.findEditor();
            if (!finalEditor || !flowPromptMatches(GoogleFlowDOMDriver.editorText(finalEditor), payload.prompt)) throw Error("FLOW_DRAFT_VERIFICATION_FAILED: prompt readback no longer matches after attachment verification.");
            draftInputsVerified = true;
            preSubmitSnapshots.set(resultIdentifier, GoogleFlowDOMDriver.snapshotMedia());
            const baselineTiles = new Set(document.querySelectorAll("flow-grid-tile-container"));
            const baselineTileState = new Map(Array.from(baselineTiles, (tile) => [tile, GoogleFlowDOMDriver.tileSignature(tile, payload.mediaType)]));
            const tracked = { prompt: payload.prompt, mediaType: payload.mediaType, createdAt: Date.now(), baselineTiles, baselineTileState, baselineMedia: new Set(preSubmitSnapshots.get(resultIdentifier)), expectedReferenceCount: payload.frames ? 0 : (payload.refMedia || []).length, expectedFrames: { first: !!payload.frames?.firstFrame, last: !!payload.frames?.lastFrame }, inputsVerifiedAtSubmit: false, refMedia: payload.refMedia || [], frames: payload.frames };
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
            tracked.submittedAt = Date.now();
            checkpointFlowRequests();
            await GoogleFlowDOMDriver.submitAndConfirm(verifiedButton, tracked, async () => {
              const reply = await chrome.runtime.sendMessage({ action: "FLOW_ACTIVATE_GENERATE", payload: { projectId: currentProjectId, prompt: payload.prompt } });
              console.info("[AI Workflow Studio] Generate activation response", JSON.stringify({ success: reply?.success, error: reply?.error, resultIdentifier }));
              if (!reply?.success) throw Error(reply?.error || "FLOW_ACTIVATION_FAILED");
              submitted = true;
            });
            tracked.submissionAck ||= "unconfirmed";
            checkpointFlowRequests();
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
        if (tracked?.mediaType === "Video" && tracked.tile && (handle.autoDownload || handle.managedDownload || !newMedia && tracked.tile.querySelector("flow-video-tile img"))) {
          const thumbnail = tracked.tile.querySelector("flow-video-tile img.thumbnail");
          if (tracked.tile.querySelector("flow-pending-tile") || /\d+%/.test(tracked.tile.textContent || "") || !thumbnail?.complete || !thumbnail.naturalWidth) {
            sendResponse({ success: true, state: "running", executionHandle: handle });
            return true;
          }
          if (!handle.autoDownload && !handle.managedDownload) {
            sendResponse({ success: false, state: "needs_user_action", errorCode: "FLOW_VIDEO_MANUAL_EXPORT_REQUIRED", userActionPrompt: "Enable Auto download for DOM-rendered Flow videos or export the original manually.", executionHandle: handle });
            return true;
          }
          if (!pendingVideoExports.has(resultIdentifier)) {
            tracked.tile.setAttribute("data-aiws-export", resultIdentifier);
            const title = tracked.tile.getAttribute("aria-label") || "";
            const task = chrome.runtime.sendMessage({ action: "FLOW_EXPORT_VIDEO", payload: { token: resultIdentifier, title, projectId: handle.projectId, original: !!handle.managedDownload } }).then((reply) => {
              console.info("[AI Workflow Studio] Export response", JSON.stringify({ resultIdentifier, success: reply?.success, error: reply?.error, bytes: reply?.receipt?.bytes, filename: reply?.receipt?.filename }));
              if (!reply?.success) throw Error(reply?.error || "FLOW_EXPORT_FAILED");
              const result = { success: true, state: "completed", outputs: [{ id: resultIdentifier, url: reply.receipt.url, mimeType: "video/mp4" }], downloadReceipt: reply.receipt, executionHandle: handle };
              completedResults.set(resultIdentifier, result);
              checkpointFlowRequests();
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
          const submitElapsed = tracked?.submittedAt ? Date.now() - tracked.submittedAt : elapsed;
          const hasNewTile = tracked ? Array.from(document.querySelectorAll("flow-grid-tile-container")).some((t) => !tracked.baselineTiles.has(t)) : false;
          const hasPendingUi = Boolean(
            tracked?.tile || hasNewTile || tracked && GoogleFlowDOMDriver.hasTileEvidence(tracked) || document.querySelector("flow-pending-tile") || document.querySelector('[role="progressbar"]')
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
              FlowV2Driver.assertTrackedInputsReady(tracked.expectedReferenceCount || 0, tracked.expectedFrames || { first: false, last: false }, tracked.refMedia || [], tracked.frames);
              inputsReadyNow = true;
            } catch (error) {
              inputRecheckError = String(error?.message || error);
            }
          }
          const retryCandidate = submitElapsed >= 3e4 && !hasPendingUi && submitIdle && tracked?.submissionAck === "unconfirmed" && sameDraft && (tracked.submissionRetryCount || 0) < 1;
          if (tracked) tracked.unconfirmedIdlePolls = retryCandidate ? (tracked.unconfirmedIdlePolls || 0) + 1 : 0;
          if (retryCandidate && (tracked?.unconfirmedIdlePolls || 0) >= 2) {
            tracked.submissionRetryCount = (tracked.submissionRetryCount || 0) + 1;
            checkpointFlowRequests();
            console.warn("[AI Workflow Studio] Flow submission unconfirmed after two idle checks; verifying inputs before one guarded retry", JSON.stringify({ resultIdentifier, projectId: handle.projectId, elapsedMs: submitElapsed, referenceCount: tracked.expectedReferenceCount || 0, frames: tracked.expectedFrames }));
            void (async () => {
              try {
                const editorNow = GoogleFlowDOMDriver.findEditor();
                const currentDraft = editorNow ? GoogleFlowDOMDriver.editorText(editorNow) : "";
                if (!editorNow || !flowPromptMatches(currentDraft, tracked.prompt)) throw Error("FLOW_DRAFT_CHANGED_OR_CONSUMED: refusing to restore or resend an ambiguous prompt.");
                const appearedBeforeRepair = GoogleFlowDOMDriver.findNewGenerationTile(tracked);
                if (GoogleFlowDOMDriver.hasTileEvidence(tracked)) {
                  tracked.tile = appearedBeforeRepair || void 0;
                  tracked.submissionAck = "new_tile";
                  sendResponse({ success: true, state: "running", stage: "submission_acknowledged", message: "Flow changed a result tile during the retry check; no second Generate action was sent.", executionHandle: handle });
                  return;
                }
                const buttonBeforeRepair = GoogleFlowDOMDriver.findSubmitButton();
                if (!buttonBeforeRepair || buttonBeforeRepair.disabled || buttonBeforeRepair.getAttribute("aria-disabled") === "true" || document.querySelector('flow-pending-tile,[role="progressbar"]')) {
                  tracked.submissionAck = "generate_disabled";
                  sendResponse({ success: true, state: "running", stage: "submission_acknowledged", message: "Flow changed to a busy state during the retry check; no second Generate action was sent.", executionHandle: handle });
                  return;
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
                await GoogleFlowDOMDriver.ensurePrompt(tracked.prompt);
                FlowV2Driver.assertFramesReady({ frames: tracked.frames });
                FlowV2Driver.assertReferencesReady({ refMedia: tracked.refMedia || [] });
                const repairedEditor = GoogleFlowDOMDriver.findEditor();
                if (!repairedEditor || !flowPromptMatches(GoogleFlowDOMDriver.editorText(repairedEditor), tracked.prompt)) throw Error("FLOW_DRAFT_VERIFICATION_FAILED: repaired prompt does not match the submitted prompt.");
                const appearedDuringRepair = GoogleFlowDOMDriver.findNewGenerationTile(tracked);
                if (GoogleFlowDOMDriver.hasTileEvidence(tracked)) {
                  tracked.tile = appearedDuringRepair || void 0;
                  tracked.submissionAck = "new_tile";
                  sendResponse({ success: true, state: "running", stage: "submission_acknowledged", message: "Flow changed a result tile while inputs were being checked; no second Generate action was sent.", executionHandle: handle });
                  return;
                }
                const retryButton = await FlowV2Driver.wait(() => {
                  const button = GoogleFlowDOMDriver.findSubmitButton();
                  return button && !button.disabled && button.getAttribute("aria-disabled") !== "true" && button;
                }, "Generate enabled after Flow input repair");
                const finalDraftEditor = GoogleFlowDOMDriver.findEditor();
                if (!finalDraftEditor || !flowPromptMatches(GoogleFlowDOMDriver.editorText(finalDraftEditor), tracked.prompt)) throw Error("FLOW_DRAFT_CHANGED_OR_CONSUMED: prompt changed immediately before the guarded retry.");
                const appearedAtSubmit = GoogleFlowDOMDriver.findNewGenerationTile(tracked);
                if (GoogleFlowDOMDriver.hasTileEvidence(tracked)) {
                  tracked.tile = appearedAtSubmit || void 0;
                  tracked.submissionAck = "new_tile";
                  sendResponse({ success: true, state: "running", stage: "submission_acknowledged", message: "Flow changed a result tile immediately before retry; no second Generate action was sent.", executionHandle: handle });
                  return;
                }
                tracked.submittedAt = Date.now();
                tracked.unconfirmedIdlePolls = 0;
                tracked.submissionAck = "unconfirmed";
                await GoogleFlowDOMDriver.submitAndConfirm(retryButton, tracked, async () => {
                  const reply = await chrome.runtime.sendMessage({ action: "FLOW_ACTIVATE_GENERATE", payload: { projectId: handle.projectId, prompt: tracked.prompt } });
                  if (!reply?.success) throw Error(reply?.error || "FLOW_GENERATE_RETRY_FAILED");
                });
                tracked.createdAt = Date.now();
                sendResponse({ success: true, state: "running", stage: "submission_retry", message: "Flow showed the same unchanged prompt and idle Generate control on two checks; inputs were verified and one guarded retry was sent.", executionHandle: handle });
              } catch (error) {
                sendResponse({ success: false, state: "needs_reconciliation", errorCode: "FLOW_SUBMISSION_REPAIR_FAILED", stage: "submit", error: `Flow did not acknowledge the first submission and the guarded prompt/media repair failed: ${error?.message || error}`, userActionPrompt: "Inspect the Flow composer and generated tiles. The workflow did not send another Generate action after the repair failed.", executionHandle: handle });
              }
            })();
            return true;
          }
          if (elapsed > 9e4 && !hasPendingUi && submitIdle) {
            const retried = (tracked?.submissionRetryCount || 0) > 0;
            const submissionAccepted = tracked?.submissionAck === "new_tile" || tracked?.submissionAck === "generate_disabled" || tracked?.submissionAck === "prompt_consumed";
            const inputStateChanged = !!tracked?.inputsVerifiedAtSubmit && (!sameDraft || !inputsReadyNow);
            sendResponse({
              success: false,
              state: "needs_reconciliation",
              errorCode: submissionAccepted ? "FLOW_SUBMISSION_ACK_WITHOUT_RESULT" : retried ? "FLOW_SUBMISSION_NOT_OBSERVED_AFTER_RETRY" : inputStateChanged ? "FLOW_SUBMISSION_INPUTS_CHANGED_ON_RECHECK" : tracked?.inputsVerifiedAtSubmit ? "FLOW_GENERATE_STUCK_AFTER_INPUTS_VERIFIED" : "FLOW_SUBMISSION_NOT_OBSERVED",
              error: retried ? `Flow still shows the unchanged prompt and idle Generate button after one guarded retry; no generation tile/progress was observed after ${Math.round(elapsed / 1e3)}s for task ${handle.jobId}/${handle.itemId}.` : submissionAccepted ? `Flow showed submission evidence (${tracked?.submissionAck}), but the result tile/progress was not available for this handle after ${Math.round(elapsed / 1e3)}s. The prompt/media were not resent to avoid creating a duplicate task (${handle.jobId}/${handle.itemId}).` : inputStateChanged ? `The pre-submit inputs were verified, but the live recheck found ${!sameDraft ? "the prompt is no longer an exact match" : inputRecheckError || "a requested image/frame missing or not loaded"}. No automatic resend was made; inspect this Flow draft before reconciling task ${handle.jobId}/${handle.itemId}.` : tracked?.inputsVerifiedAtSubmit ? `Flow image/frame input(s) and full prompt were verified in the composer before Generate, but no generation tile/progress appeared after ${Math.round(elapsed / 1e3)}s for task ${handle.jobId}/${handle.itemId}. The task is stuck at Flow's Generate acknowledgement/dispatch stage; do not add duplicate inputs.` : `No active Flow generation tile or progress was observed after ${Math.round(elapsed / 1e3)}s for task ${handle.jobId}/${handle.itemId}.`,
              userActionPrompt: submissionAccepted ? "Flow showed signs that the original Generate action was accepted. Inspect the Flow project before retrying to avoid a duplicate." : inputStateChanged ? "Flow prompt or media changed after the pre-submit check. The workflow will not overwrite or resend an ambiguous draft. Inspect the Flow tab before reconciling this task." : tracked?.inputsVerifiedAtSubmit ? "The exact prompt and loaded image/frame inputs were rechecked. One resend is attempted only after the same prompt and idle Generate control are observed twice; inspect the Flow tab before any manual retry." : "Inspect the Flow tab to verify whether generation started before retrying.",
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
        refreshMuseTask();
        const onMuse = /(^|\.)muse\.ai$/i.test(location.hostname);
        const isThreadPage = onMuse && /^\/thread(?:\/|$)/i.test(location.pathname);
        const login = Array.from(document.querySelectorAll("input")).some((e) => /email|phone|mobile/i.test([e.name, e.type, e.getAttribute("aria-label")].join(" "))) || /Đăng nhập hoặc tạo tài khoản|Log in or sign up/i.test(document.body.innerText);
        const editor = document.querySelector('textarea[aria-label*="Nh\u1EAFn tin" i], textarea[placeholder*="Nh\u1EAFn tin" i], textarea[aria-label*="Message" i], textarea[placeholder*="Message" i], [contenteditable="true"][role="textbox"], textarea');
        if (!onMuse) {
          sendResponse({ ready: false, authenticated: false, errorCode: "WRONG_PAGE", details: "Open https://muse.ai to use Muse." });
        } else if (login) {
          sendResponse({ ready: false, authenticated: false, errorCode: "NOT_SIGNED_IN", details: "Muse requires sign-in before running." });
        } else if (!isThreadPage) {
          sendResponse({ ready: false, authenticated: true, errorCode: "WRONG_PAGE", details: "Open https://muse.ai/thread/new to use Muse Spark 1.3." });
        } else if (!editor) {
          sendResponse({ ready: false, authenticated: true, errorCode: "COMPOSER_NOT_READY", details: "Muse composer is not ready on this page." });
        } else {
          const busy = !!activeMuseTask || !!museStopButton();
          sendResponse({ ready: true, authenticated: true, busy, executionHandle: activeMuseTask || void 0, details: busy ? "Muse \u0111ang x\u1EED l\xFD nhi\u1EC7m v\u1EE5 trong thread n\xE0y." : "Muse thread composer ready" });
        }
        return true;
      }
      case "SUBMIT_MUSE_PROMPT": {
        refreshMuseTask();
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
        const editor = document.querySelector('textarea[aria-label*="Nh\u1EAFn tin" i], textarea[placeholder*="Nh\u1EAFn tin" i], textarea[aria-label*="Message" i], textarea[placeholder*="Message" i], [contenteditable="true"][role="textbox"], textarea');
        if (!editor) {
          sendResponse({ success: false, state: "needs_user_action", errorCode: "MUSE_COMPOSER_NOT_FOUND", error: "Muse prompt composer not found." });
          return true;
        }
        const resultIdentifier = `muse_${payload.jobId}_${payload.itemId}_${Date.now()}`;
        const beforeMedia = new Set(Array.from(document.querySelectorAll("video, img")).map((el) => el.currentSrc || el.src).filter(Boolean));
        museVideoUrls().forEach((url) => beforeMedia.add(url));
        museOutputMedia(payload.prompt || "", /* @__PURE__ */ new Set()).urls.forEach((url) => beforeMedia.add(url));
        preSubmitSnapshots.set(resultIdentifier, beforeMedia);
        requests.set(resultIdentifier, { prompt: payload.prompt || "", mediaType: payload.mediaType || "Video", createdAt: Date.now(), baselineTiles: new Set(document.querySelectorAll("video")), baselineMedia: beforeMedia });
        const handle = { tabId: payload.tabId, jobId: payload.jobId, itemId: payload.itemId, resultIdentifier, duration: payload.duration };
        activeMuseTask = { ...handle, startTime: Date.now() };
        (async () => {
          let submitted = false;
          try {
            if (Array.isArray(payload.refMedia) && payload.refMedia.length > 0) {
              const fileInput = document.querySelector('input[type="file"]');
              if (!fileInput) throw Error("MUSE_FILE_INPUT_NOT_FOUND");
              const dt = new DataTransfer();
              for (let i = 0; i < payload.refMedia.length; i++) {
                const ref = payload.refMedia[i];
                if (!ref?.base64) throw Error(`MUSE_REFERENCE_BYTES_MISSING: ref ${i + 1}`);
                const bin = atob(ref.base64);
                const bytes = new Uint8Array(bin.length);
                for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
                dt.items.add(new File([bytes], ref.name || `ref-${i + 1}.png`, { type: ref.mimeType || "image/png" }));
              }
              if (dt.files.length !== payload.refMedia.length) {
                throw Error(`MUSE_REFERENCE_COUNT_MISMATCH: expected ${payload.refMedia.length}, attached ${dt.files.length}`);
              }
              fileInput.files = dt.files;
              fileInput.dispatchEvent(new Event("change", { bubbles: true }));
              await new Promise((r) => setTimeout(r, 400));
            }
            if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
              editor.focus();
              const setter = Object.getOwnPropertyDescriptor(
                editor instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
                "value"
              )?.set;
              if (!setter) throw Error("MUSE_COMPOSER_SETTER_MISSING");
              setter.call(editor, payload.prompt || "");
              editor.dispatchEvent(new Event("input", { bubbles: true }));
            } else {
              editor.focus();
              editor.textContent = payload.prompt || "";
              editor.dispatchEvent(new Event("input", { bubbles: true }));
            }
            await new Promise((r) => setTimeout(r, 150));
            const prompt = String(payload.prompt || "");
            const readEditor = () => editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement ? editor.value : editor.textContent || "";
            if (readEditor() !== prompt) throw Error("MUSE_PROMPT_READBACK_MISMATCH");
            const sendBtn = document.querySelector('button[type="submit"], button[aria-label*="G\u1EEDi" i], button[aria-label*="Send" i]');
            if (!sendBtn || sendBtn.disabled || sendBtn.getAttribute("aria-disabled") === "true") {
              throw Error("MUSE_SEND_BUTTON_UNAVAILABLE");
            }
            const originalThread = location.pathname.match(/^\/thread\/([^/]+)/)?.[1];
            const readChat = () => {
              const chat = document.querySelector('[role="log"], [aria-label="Tin nh\u1EAFn chat"]') || document.querySelector("main") || document.body;
              return chat.innerText || chat.textContent || "";
            };
            const beforeChat = readChat();
            submitted = true;
            sendBtn.click();
            const accepted = () => {
              const thread = location.pathname.match(/^\/thread\/([^/]+)/)?.[1];
              const currentEditor = document.querySelector('textarea[aria-label*="Nh\u1EAFn tin" i],textarea[placeholder*="Nh\u1EAFn tin" i],textarea[aria-label*="Message" i],textarea[placeholder*="Message" i],[contenteditable="true"][role="textbox"],textarea');
              const value = currentEditor instanceof HTMLTextAreaElement ? currentEditor.value : currentEditor?.textContent || "";
              return museMessageAccepted(beforeChat, readChat(), prompt, value, originalThread, thread);
            };
            if (!accepted()) {
              await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => {
                  clearInterval(interval);
                  const thread = location.pathname.match(/^\/thread\/([^/]+)/)?.[1];
                  if (editor.isConnected && readEditor() === prompt && readChat() === beforeChat && thread === originalThread && !museStopButton()) submitted = false;
                  reject(Error("MUSE_SUBMIT_NOT_ACCEPTED"));
                }, 15e3);
                const interval = setInterval(() => {
                  if (accepted()) {
                    clearTimeout(timeout);
                    clearInterval(interval);
                    resolve();
                  }
                }, 200);
              });
            }
            const threadId = location.pathname.match(/^\/thread\/([^/]+)/)?.[1];
            submitted = true;
            sendResponse({
              success: true,
              state: "running",
              executionHandle: threadId && threadId !== "new" ? { ...handle, threadId } : handle
            });
          } catch (err) {
            if (!submitted) {
              activeMuseTask = null;
              preSubmitSnapshots.delete(resultIdentifier);
              requests.delete(resultIdentifier);
            }
            sendResponse({
              success: false,
              state: submitted ? "needs_reconciliation" : "needs_user_action",
              errorCode: submitted ? "MUSE_SUBMISSION_UNCERTAIN" : String(err?.message || "").match(/\b([A-Z][A-Z0-9_]{3,})\b/)?.[1] || "MUSE_SUBMIT_FAILED",
              error: err?.message || String(err),
              executionHandle: submitted ? handle : void 0
            });
          }
        })();
        return true;
      }
      case "POLL_MUSE_RESULT": {
        const handle = payload?.handle || payload;
        const resultIdentifier = handle?.resultIdentifier;
        const currentThreadMatch = location.pathname.match(/\/thread\/([a-zA-Z0-9_-]+)/);
        const museTracked = requests.get(resultIdentifier);
        try {
          const threadId = bindMuseThread(handle?.threadId, currentThreadMatch?.[1], museTracked?.prompt || "", document.body.innerText || document.body.textContent || "");
          if (threadId) handle.threadId = threadId;
        } catch (error) {
          if (error.message === "MUSE_THREAD_UNVERIFIED" && activeMuseTask && activeMuseTask.resultIdentifier === resultIdentifier && Date.now() - activeMuseTask.startTime < 3e4) {
            sendResponse({ success: true, state: "running", stage: "awaiting_thread_confirmation", executionHandle: handle });
            return true;
          }
          sendResponse({
            success: false,
            state: "needs_reconciliation",
            errorCode: error.message,
            error: `Muse tab navigated to thread '${currentThreadMatch?.[1]}' (expected '${handle.threadId}').`,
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
        const directVideos = Array.from(document.querySelectorAll("video")).filter((v) => !isUiOrAvatarVideo(v) && !tracked?.baselineTiles.has(v)).map((v) => v.currentSrc || v.src || v.querySelector("source")?.src || "").filter((u) => u && !beforeMedia.has(u));
        const media = museOutputMedia(tracked?.prompt || "", beforeMedia, directVideos.length === 0 && !museOpenedPreviews.has(resultIdentifier), tracked?.baselineTiles);
        if (media.opened) museOpenedPreviews.add(resultIdentifier);
        const videos = Array.from(/* @__PURE__ */ new Set([...directVideos, ...media.urls]));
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
        const activity = museActivity(tracked?.prompt || "");
        if (activity.terminal) {
          if (activeMuseTask?.resultIdentifier === resultIdentifier) activeMuseTask = null;
          sendResponse({ success: false, state: "failed", errorCode: activity.terminal === "cancelled" ? "MUSE_TASK_CANCELLED" : "MUSE_TASK_FAILED", stage: activity.terminal, error: "Muse " + activity.terminal + " the current task.", executionHandle: handle });
          return true;
        }
        if (elapsed > 3e5 && !activity.running && activity.stage === "submitted") {
          sendResponse({ success: false, state: "needs_reconciliation", errorCode: "MUSE_SUBMISSION_NOT_OBSERVED", error: "No current task or new result observed. Inspect this Muse thread; no request was resent.", executionHandle: handle });
          return true;
        }
        sendResponse({ success: true, state: "running", stage: media.opened ? "opening_video_result" : activity.stage, executionHandle: handle });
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
