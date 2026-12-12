import assert from 'node:assert/strict';

const base = process.env.SMOKE_BASE_URL ?? 'http://localhost:3000';
const actions = JSON.parse(process.env.SMOKE_AUTH_ACTIONS ?? '{}');
const refusal = 'Too many attempts. Please try again in 10 minutes.';
// The shop is signed into with Google only (2026-12-13): the email sign-in, sign-up and password actions must not
// be in the image at all, and the verification resend (for links sent before then) keeps its limit.
for (const removed of ['submitSignUp', 'submitSignIn', 'submitForgotPassword', 'submitResetPassword']) {
  assert.equal(actions[removed], undefined, `Removed action is still built: ${removed}`);
}
for (const [name, path] of [
  ['resendVerificationEmail', '/verify-email'],
]) {
  assert.ok(actions[name], `Missing built action: ${name}`);
  for (const token of [null, 'x'.repeat(2049)]) {
    const body = new FormData();
    if (token) body.set('_1_cf-turnstile-response', token);
    body.set('0', JSON.stringify([{}, '$K1']));
    const result = await fetch(new URL(path, base), {
      method: 'POST', body, headers: { 'next-action': actions[name] },
      signal: AbortSignal.timeout(30000),
    });
    assert.equal(result.status, 200);
    const response = await result.text();
    assert.ok(response.includes('Please complete the security check and try again.'), `${name} refuses a missing or oversized token`);
    assert.ok(response.includes('message'));
  }
  for (let attempt = 0; attempt < 6; attempt++) {
    // React multipart action encoding, with Cloudflare's published dummy token.
    // Invalid input must exercise validation without sending email or creating a login.
    const body = new FormData();
    // FormData parts precede the root: the streaming decoder resolves root eagerly.
    body.set('_1_cf-turnstile-response', 'XXXX.DUMMY.TOKEN.XXXX');
    body.set('0', JSON.stringify([{}, '$K1']));
    const result = await fetch(new URL(path, base), {
      method: 'POST', body,
      headers: {
        'next-action': actions[name],
        'x-forwarded-for': `198.51.100.${attempt}, 203.0.113.190`,
      },
      signal: AbortSignal.timeout(30000),
    });
    assert.equal(result.status, 200, `${name} attempt ${attempt + 1}`);
    const response = await result.text();
    if (attempt < 5) {
      assert.ok(!response.includes(refusal), `${name} must permit first five attempts`);
      assert.ok(response.includes('Enter a valid email address'));
    } else {
      assert.ok(response.includes(refusal), `${name} must refuse sixth attempt despite spoofed prefixes`);
      assert.ok(response.includes('message'));
    }
  }
}
console.log('The email auth actions are gone, and the verification resend refuses the sixth attempt over container HTTP.');
