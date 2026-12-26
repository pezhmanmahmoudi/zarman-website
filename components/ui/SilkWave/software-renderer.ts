// Browsers without a graphics chip draw WebGL on the CPU (SwiftShader, llvmpipe).
// There even one frame of this shader blocks the page for a few hundred ms, so
// the pre-rendered still is shown instead.
export function isSoftwareRenderer(gl: WebGL2RenderingContext) {
  try {
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
  } catch {
    return false;
  }
}
