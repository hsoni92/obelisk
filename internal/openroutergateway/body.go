package openroutergateway

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net"
	"net/http"
	"regexp"
	"strings"
)

// maxRequestBody bounds what is buffered for one request (audio uploads are the largest).
const maxRequestBody = 100 << 20

// requestBody is a JSON or multipart body whose model the gateway can read and replace.
type requestBody struct {
	raw       []byte
	boundary  string // set for multipart bodies
	model     string
	hasModels bool // carries a "models" fallback list
	stream    bool
}

var errBadBody = errors.New("invalid request body")

func parseBody(contentType string, raw []byte) (requestBody, error) {
	b := requestBody{raw: raw}
	mediaType, params, _ := mime.ParseMediaType(contentType)
	if mediaType == "multipart/form-data" {
		b.boundary = params["boundary"]
		// Text before the first boundary is ignored by multipart readers but not by others.
		if b.boundary == "" || !bytes.HasPrefix(raw, []byte("--"+b.boundary)) {
			return b, errBadBody
		}
		r := multipart.NewReader(bytes.NewReader(raw), b.boundary)
		for {
			part, err := r.NextPart()
			if err == io.EOF {
				return b, nil
			}
			if err != nil {
				return b, errBadBody
			}
			// Providers may match field names loosely, so a second spelling is refused.
			switch name := part.FormName(); {
			case name == "model" && b.model == "":
				value, err := io.ReadAll(io.LimitReader(part, 512))
				if err != nil {
					return b, errBadBody
				}
				b.model = strings.TrimSpace(string(value))
			case strings.EqualFold(name, "model") || strings.EqualFold(name, "models"):
				return b, errors.New(`send exactly one "model" field`)
			case name == "stream":
				value, _ := io.ReadAll(io.LimitReader(part, 8))
				b.stream = string(value) == "true"
			}
		}
	}
	var doc struct {
		Model  json.RawMessage `json:"model"`
		Models json.RawMessage `json:"models"`
		Stream json.RawMessage `json:"stream"`
	}
	if len(bytes.TrimSpace(raw)) > 0 && json.Unmarshal(raw, &doc) == nil {
		_ = json.Unmarshal(doc.Model, &b.model)
		b.model = strings.TrimSpace(b.model)
		b.hasModels = len(doc.Models) > 0 && string(doc.Models) != "null" && string(doc.Models) != "[]"
		b.stream = string(doc.Stream) == "true"
	}
	return b, nil
}

// withModel returns the body addressed to a route target.
func (b requestBody) withModel(model, voice string) ([]byte, error) {
	if b.boundary == "" {
		var doc map[string]json.RawMessage
		if err := json.Unmarshal(b.raw, &doc); err != nil {
			return nil, errBadBody
		}
		set := func(key, value string) {
			encoded, _ := json.Marshal(value)
			doc[key] = encoded
		}
		set("model", model)
		if voice != "" {
			set("voice", voice)
		}
		return json.Marshal(doc)
	}
	var out bytes.Buffer
	w := multipart.NewWriter(&out)
	if err := w.SetBoundary(b.boundary); err != nil {
		return nil, errBadBody
	}
	r := multipart.NewReader(bytes.NewReader(b.raw), b.boundary)
	for {
		part, err := r.NextRawPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, errBadBody
		}
		dst, err := w.CreatePart(part.Header)
		if err != nil {
			return nil, err
		}
		if part.FormName() == "model" {
			_, err = io.WriteString(dst, model)
		} else {
			_, err = io.Copy(dst, part)
		}
		if err != nil {
			return nil, err
		}
	}
	if err := w.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// unsupportedRe matches a 400 that blames the target's abilities rather than the request.
var unsupportedRe = regexp.MustCompile(`(?i)unsupported|not supported|does ?n[o']t support|can ?n[o']t serve|not a valid model|no endpoints? (found|available)`)

// targetUnsupported reports whether a route should try another target after a 400. The body is
// restored so it can still be returned to the client.
func targetUnsupported(resp *http.Response) bool {
	head, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<10))
	resp.Body = struct {
		io.Reader
		io.Closer
	}{io.MultiReader(bytes.NewReader(head), resp.Body), resp.Body}
	return unsupportedRe.Match(head)
}

// neverSent reports a transport error from before the provider could have received anything.
func neverSent(err error) bool {
	var op *net.OpError
	return errors.As(err, &op) && op.Op == "dial"
}
