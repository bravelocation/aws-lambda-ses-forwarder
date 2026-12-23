/* global describe, it */

const assert = require("assert");
const fs = require("fs");
const index = require("../index");

function eventFixture() {
  return JSON.parse(fs.readFileSync("test/assets/event.json"));
}

describe('index.js', function() {
  describe('#handler()', function() {
    it('exports a promise-returning, callback-free Lambda entry point',
      async function() {
        const event = eventFixture();
        event.Records[0].ses.receipt.spamVerdict = {status: "FAIL"};
        assert.equal(index.handler.length, 2);
        const result = index.handler(event, {});
        assert.ok(result instanceof Promise);
        await result;
      });
  });

  describe('#forward()', function() {
    it('waits until S3 and SES processing is complete', async function() {
      const calls = [];
      const overrides = {
        s3: {
          copyObject: async function(options) {
            calls.push("copy");
            assert.equal(options.Bucket, "bucket");
          },
          getObject: async function() {
            calls.push("get");
            return {Body: {transformToString: async () => "email data"}};
          }
        },
        ses: {
          sendRawEmail: async function(options) {
            calls.push("send");
            assert.deepStrictEqual(options.Destinations, ["jim@example.com"]);
            assert.ok(Buffer.isBuffer(options.RawMessage.Data));
          }
        },
        config: {
          emailBucket: "bucket",
          emailKeyPrefix: "prefix/",
          forwardMapping: {"info@example.com": ["jim@example.com"]}
        }
      };
      await index.forward(eventFixture(), {}, overrides);
      assert.deepStrictEqual(calls, ["copy", "get", "send"]);
    });

    it('exits without AWS calls when recipients do not match',
      async function() {
        await index.forward(eventFixture(), {}, {
          config: {forwardMapping: {}},
          s3: {copyObject: async () => assert.fail("Unexpected S3 call")},
          ses: {sendRawEmail: async () => assert.fail("Unexpected SES call")}
        });
      });

    it('exits without AWS calls for spam messages', async function() {
      const event = eventFixture();
      event.Records[0].ses.receipt.virusVerdict = {status: "FAIL"};
      await index.forward(event, {}, {
        s3: {copyObject: async () => assert.fail("Unexpected S3 call")},
        ses: {sendRawEmail: async () => assert.fail("Unexpected SES call")}
      });
    });

    it('should accept async functions as steps', async function() {
      let checked = false;
      await index.forward({}, {}, {
        steps: [async function(data) {
          assert.ok(data.context);
          checked = true;
          return data;
        }]
      });
      assert.equal(checked, true);
    });

    it('should reject for invalid steps', async function() {
      await assert.rejects(index.forward({}, {}, {steps: [1, ['test']]}),
        /Step returned error/);
    });

    it('should reject for a rejected step', async function() {
      let logged = false;
      await assert.rejects(index.forward({}, {}, {
        steps: [async function() {
          throw new Error("mock error");
        }],
        log: function() {
          logged = true;
        }
      }), /Step returned error/);
      assert.equal(logged, true);
    });
  });
});
