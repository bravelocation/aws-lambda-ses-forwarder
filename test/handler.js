/* global describe, it */

var assert = require("assert");
var fs = require("fs");

var index = require("../index");

describe('index.js', function() {
  describe('#handler()', function() {
    it('returns a promise and completes a successful forward', async function() {
      var event = JSON.parse(fs.readFileSync("test/assets/event.json"));
      var calls = [];
      var overrides = {
        s3: {
          copyObject: function(options, callback) {
            calls.push("copy");
            callback(null);
          },
          getObject: function(options, callback) {
            calls.push("get");
            callback(null, {Body: Buffer.from("email data")});
          }
        },
        ses: {
          sendRawEmail: function(options, callback) {
            calls.push("send");
            callback(null, {status: "ok"});
          }
        },
        config: {
          emailBucket: "bucket",
          emailKeyPrefix: "prefix/",
          forwardMapping: {"info@example.com": ["jim@example.com"]}
        }
      };

      assert.equal(index.handler.length, 2);
      await index.handler(event, {}, overrides);
      assert.deepStrictEqual(calls, ["copy", "get", "send"]);
    });

    it('should accept promise-returning custom steps', async function() {
      var completed = false;
      await index.handler({}, {}, {
        steps: [function(data) {
          assert.ok(data.context);
          completed = true;
          return Promise.resolve(data);
        }]
      });
      assert.equal(completed, true);
    });

    it('should stop when there are no mapped recipients', async function() {
      var event = JSON.parse(fs.readFileSync("test/assets/event.json"));
      await index.handler(event, {}, {
        config: {forwardMapping: {}},
        s3: {copyObject: function() { assert.fail("Unexpected S3 call"); }},
        ses: {sendRawEmail: function() { assert.fail("Unexpected SES call"); }}
      });
    });

    it('should resolve without processing spam messages', async function() {
      var event = JSON.parse(fs.readFileSync("test/assets/event.json"));
      event.Records[0].ses.receipt.virusVerdict = {status: "FAIL"};
      await index.handler(event, {});
    });

    it('should reject for invalid steps', async function() {
      await assert.rejects(index.handler({}, {}, {steps: [1, ['test']]}),
        /Step returned error/);
    });

    it('should reject when a step fails', async function() {
      await assert.rejects(index.handler({}, {}, {
        steps: [function() { return Promise.reject(new Error("mock error")); }]
      }), /Step returned error/);
    });
  });
});
