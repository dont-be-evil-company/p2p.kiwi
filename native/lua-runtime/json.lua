local json = {}

local function skip(str, i)
  return (str:find('[^ \n\r\t]', i) or (#str + 1))
end

local decode_value

local function decode_string(str, i)
  i = i + 1
  local out = {}
  while i <= #str do
    local c = str:sub(i, i)
    if c == '"' then
      return table.concat(out), i + 1
    elseif c == '\\' then
      local n = str:sub(i + 1, i + 1)
      local map = { ['"'] = '"', ['\\'] = '\\', ['/'] = '/', b = '\b', f = '\f', n = '\n', r = '\r', t = '\t' }
      if n == 'u' then
        local hex = str:sub(i + 2, i + 5)
        out[#out + 1] = string.char(tonumber(hex, 16) % 256)
        i = i + 6
      else
        out[#out + 1] = map[n] or n
        i = i + 2
      end
    else
      out[#out + 1] = c
      i = i + 1
    end
  end
  error('unterminated string')
end

local function decode_number(str, i)
  local num = str:match('^-?%d+%.?%d*[eE]?[+-]?%d*', i)
  return tonumber(num), i + #num
end

local function decode_array(str, i)
  local arr = {}
  i = skip(str, i + 1)
  if str:sub(i, i) == ']' then
    return arr, i + 1
  end
  while true do
    local value
    value, i = decode_value(str, i)
    arr[#arr + 1] = value
    i = skip(str, i)
    local c = str:sub(i, i)
    if c == ']' then
      return arr, i + 1
    elseif c ~= ',' then
      error('expected comma in array')
    end
    i = skip(str, i + 1)
  end
end

local function decode_object(str, i)
  local obj = {}
  i = skip(str, i + 1)
  if str:sub(i, i) == '}' then
    return obj, i + 1
  end
  while true do
    if str:sub(i, i) ~= '"' then
      error('expected object key')
    end
    local key
    key, i = decode_string(str, i)
    i = skip(str, i)
    if str:sub(i, i) ~= ':' then
      error('expected colon')
    end
    local value
    value, i = decode_value(str, skip(str, i + 1))
    obj[key] = value
    i = skip(str, i)
    local c = str:sub(i, i)
    if c == '}' then
      return obj, i + 1
    elseif c ~= ',' then
      error('expected comma in object')
    end
    i = skip(str, i + 1)
  end
end

decode_value = function(str, i)
  i = skip(str, i)
  local c = str:sub(i, i)
  if c == '"' then
    return decode_string(str, i)
  elseif c == '{' then
    return decode_object(str, i)
  elseif c == '[' then
    return decode_array(str, i)
  elseif c == 't' and str:sub(i, i + 3) == 'true' then
    return true, i + 4
  elseif c == 'f' and str:sub(i, i + 4) == 'false' then
    return false, i + 5
  elseif c == 'n' and str:sub(i, i + 3) == 'null' then
    return nil, i + 4
  else
    return decode_number(str, i)
  end
end

function json.decode(str)
  local value = decode_value(str, 1)
  return value
end

local encode_value

local function encode_string(str)
  str = str:gsub('\\', '\\\\'):gsub('"', '\\"'):gsub('\n', '\\n'):gsub('\r', '\\r'):gsub('\t', '\\t')
  return '"' .. str .. '"'
end

local function is_array(tbl)
  local count = 0
  for key, _ in pairs(tbl) do
    if type(key) ~= 'number' then
      return false
    end
    count = count + 1
  end
  return count == #tbl
end

encode_value = function(value)
  local kind = type(value)
  if value == nil then
    return 'null'
  elseif kind == 'boolean' then
    return value and 'true' or 'false'
  elseif kind == 'number' then
    return tostring(value)
  elseif kind == 'string' then
    return encode_string(value)
  elseif kind == 'table' then
    if is_array(value) then
      local parts = {}
      for i = 1, #value do
        parts[i] = encode_value(value[i])
      end
      return '[' .. table.concat(parts, ',') .. ']'
    end
    local parts = {}
    for key, item in pairs(value) do
      parts[#parts + 1] = encode_string(tostring(key)) .. ':' .. encode_value(item)
    end
    return '{' .. table.concat(parts, ',') .. '}'
  end
  return 'null'
end

function json.encode(value)
  return encode_value(value)
end

return json
