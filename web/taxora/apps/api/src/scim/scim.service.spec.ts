import { applyPatch, parseFilter } from './scim.service';

const PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';

describe('SCIM filter', () => {
  it('parses the filters identity providers send', () => {
    expect(parseFilter('userName eq "Jane@Example.com"')).toEqual({ field: 'email', value: 'jane@example.com' });
    expect(parseFilter('externalId eq "00u1abc"')).toEqual({ field: 'externalId', value: '00u1abc' });
    expect(parseFilter(undefined)).toBeNull();
  });
  it('rejects anything else with a SCIM invalidFilter error', () => {
    expect(() => parseFilter('userName sw "j"')).toThrow();
    expect(() => parseFilter('userName eq "a" or 1 eq 1')).toThrow();
  });
});

describe('SCIM PatchOp', () => {
  it('Okta style: replace with a path', () => {
    expect(applyPatch({ schemas: [PATCH], Operations: [{ op: 'replace', path: 'active', value: false }] })).toEqual({ active: false });
  });
  it('Entra style: capitalised op, string booleans, value object without path', () => {
    expect(applyPatch({ schemas: [PATCH], Operations: [{ op: 'Replace', path: 'active', value: 'False' }] })).toEqual({ active: false });
    expect(applyPatch({ schemas: [PATCH], Operations: [{ op: 'replace', value: { active: true, displayName: 'Jane W' } }] }))
      .toEqual({ active: true, fullName: 'Jane W' });
  });
  it('emails and userName changes', () => {
    expect(applyPatch({ schemas: [PATCH], Operations: [{ op: 'replace', path: 'emails[type eq "work"].value', value: 'NEW@x.co.ke' }] }))
      .toEqual({ email: 'new@x.co.ke' });
    expect(applyPatch({ schemas: [PATCH], Operations: [{ op: 'replace', path: 'userName', value: 'a@b.co' }] })).toEqual({ email: 'a@b.co' });
  });
  it('rejects malformed bodies and unknown ops', () => {
    expect(() => applyPatch({ Operations: [] })).toThrow();
    expect(() => applyPatch({ schemas: [PATCH], Operations: [{ op: 'move', path: 'active' }] })).toThrow();
  });
});
