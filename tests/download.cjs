// Rendering the batch, encoding the images and building the ZIP all happen
// before Playwright receives a download. Keep the short timeout for UI clicks.
module.exports = async function waitForExport(page, selector) {
  const start = Date.now()
  try {
    const [file] = await Promise.all([
      page.waitForEvent('download', { timeout: 30_000 }),
      page.locator(selector).click(),
    ])
    const failure = await file.failure()
    if (failure) throw new Error(failure)
    console.log('Exported', file.suggestedFilename(), 'in', Date.now() - start, 'ms')
    return file
  } catch (cause) {
    const status = await page
      .evaluate(() => {
        const sheet = document.querySelector('#sheet[open]')
        const progress = sheet?.querySelector('progress')
        return {
          step: sheet?.querySelector('#sheet-title')?.textContent,
          activity: sheet?.querySelector('#working, [role=alert], .status')?.innerText,
          completed: progress?.value,
          total: progress?.max,
        }
      })
      .catch(() => null)
    throw new Error('Export failed at ' + selector + ' ' + JSON.stringify(status), { cause })
  }
}
