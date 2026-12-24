local script_dir = arg[0]:match('^(.*)/') or '.'
local json = dofile(script_dir .. '/json.lua')

local stdin = io.stdin
local stdout = io.stdout

local function send(payload)
  stdout:write(json.encode(payload) .. '\n')
  stdout:flush()
end

local function read_message()
  local line = stdin:read('*l')
  if not line then
    return nil
  end
  return json.decode(line)
end

local next_call = 1

local function kiwi_call(op, args)
  local id = next_call
  next_call = next_call + 1
  send({ type = 'call', id = id, op = op, args = args or {} })
  while true do
    local msg = read_message()
    if not msg then
      error('host closed')
    end
    if msg.type == 'return' and msg.id == id then
      if not msg.ok then
        error(msg.error or 'kiwi call failed')
      end
      return msg.value
    end
  end
end

local function make_kiwi(permissions)
  local kiwi = {
    log = function(...)
      local parts = {}
      for i = 1, select('#', ...) do
        parts[i] = tostring(select(i, ...))
      end
      kiwi_call('log', { message = table.concat(parts, ' ') })
    end,
    board = {
      list = function()
        return kiwi_call('boards.list', {})
      end,
      open = function(boardId)
        return kiwi_call('boards.open', { boardId = boardId })
      end,
      current = function()
        return kiwi_call('boards.current', {})
      end,
      command = function(name, args)
        return kiwi_call('boards.command', { name = name, args = args or {} })
      end,
    },
  }
  if permissions and permissions.shell then
    kiwi.shell = function(command)
      return kiwi_call('shell', { command = command })
    end
  end
  return kiwi
end

local sandbox_load = loadstring or load

while true do
  local msg = read_message()
  if not msg then
    break
  end
  if msg.type == 'run' then
    local kiwi = make_kiwi(msg.permissions)
    local env = {
      kiwi = kiwi,
      context = msg.context or {},
      assert = assert,
      error = error,
      ipairs = ipairs,
      pairs = pairs,
      next = next,
      tonumber = tonumber,
      tostring = tostring,
      type = type,
      select = select,
      unpack = unpack or table.unpack,
      pcall = pcall,
      xpcall = xpcall,
      print = kiwi.log,
      math = math,
      string = string,
      table = table,
    }
    local chunk, load_err
    if setfenv then
      chunk, load_err = sandbox_load(msg.script, 'kiwi-script')
      if chunk then
        setfenv(chunk, env)
      end
    else
      chunk, load_err = load(msg.script, 'kiwi-script', 't', env)
    end
    if not chunk then
      send({ type = 'result', id = msg.id, ok = false, error = load_err })
    else
      local ok, result = pcall(chunk)
      if ok then
        send({ type = 'result', id = msg.id, ok = true, value = result })
      else
        send({ type = 'result', id = msg.id, ok = false, error = tostring(result) })
      end
    end
  end
end
